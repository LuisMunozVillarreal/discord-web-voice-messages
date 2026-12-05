(() => {
  "use strict";

  const OGG_CAPTURE = [0x4f, 0x67, 0x67, 0x53];
  const OGG_CRC_POLYNOMIAL = 0x04c11db7;

  function readUint64LE(view, offset) {
    const low = BigInt(view.getUint32(offset, true));
    const high = BigInt(view.getUint32(offset + 4, true));
    return low | (high << 32n);
  }

  function writeUint64LE(view, offset, value) {
    view.setUint32(offset, Number(value & 0xffffffffn), true);
    view.setUint32(offset + 4, Number((value >> 32n) & 0xffffffffn), true);
  }

  function parseOggPages(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const pages = [];
    let offset = 0;
    while (offset < bytes.length) {
      if (offset + 27 > bytes.length || OGG_CAPTURE.some((byte, index) => bytes[offset + index] !== byte)) {
        throw new Error(`Invalid Ogg capture pattern at byte ${offset}`);
      }
      const segmentCount = bytes[offset + 26];
      const headerLength = 27 + segmentCount;
      if (offset + headerLength > bytes.length) throw new Error("Truncated Ogg segment table");
      const lacingValues = Array.from(bytes.subarray(offset + 27, offset + headerLength));
      const bodyLength = lacingValues.reduce((sum, value) => sum + value, 0);
      const pageLength = headerLength + bodyLength;
      if (offset + pageLength > bytes.length) throw new Error("Truncated Ogg page body");
      const view = new DataView(bytes.buffer, bytes.byteOffset + offset, pageLength);
      pages.push({
        headerType: bytes[offset + 5],
        granulePosition: readUint64LE(view, 6),
        serial: view.getUint32(14, true),
        sequence: view.getUint32(18, true),
        lacingValues,
        completedPackets: lacingValues.filter((value) => value < 255).length,
        body: bytes.slice(offset + headerLength, offset + pageLength),
      });
      offset += pageLength;
    }
    return pages;
  }

  function concatBytes(parts) {
    const length = parts.reduce((sum, part) => sum + part.length, 0);
    const result = new Uint8Array(length);
    let offset = 0;
    for (const part of parts) {
      result.set(part, offset);
      offset += part.length;
    }
    return result;
  }

  function parseOggPackets(input) {
    const packets = [];
    let fragments = [];
    for (const page of parseOggPages(input)) {
      let bodyOffset = 0;
      for (const lace of page.lacingValues) {
        fragments.push(page.body.slice(bodyOffset, bodyOffset + lace));
        bodyOffset += lace;
        if (lace < 255) {
          packets.push(concatBytes(fragments));
          fragments = [];
        }
      }
    }
    if (fragments.length) throw new Error("Ogg stream ended with an incomplete packet");
    return packets;
  }

  function packetLacing(packetLength) {
    const lacing = [];
    let remaining = packetLength;
    while (remaining >= 255) {
      lacing.push(255);
      remaining -= 255;
    }
    lacing.push(remaining);
    return lacing;
  }

  function opusPacketSamples(packet) {
    if (!packet.length) return 0;
    const toc = packet[0];
    const config = toc >> 3;
    let samplesPerFrame;
    if (config < 12) samplesPerFrame = [480, 960, 1920, 2880][config % 4];
    else if (config < 16) samplesPerFrame = [480, 960][config % 2];
    else samplesPerFrame = [120, 240, 480, 960][config % 4];
    const frameCode = toc & 3;
    const frames = frameCode === 0 ? 1 : frameCode < 3 ? 2 : (packet[1] || 0) & 0x3f;
    return samplesPerFrame * frames;
  }

  function oggCrc(bytes) {
    let crc = 0;
    for (const byte of bytes) {
      crc = (crc ^ (byte << 24)) >>> 0;
      for (let bit = 0; bit < 8; bit += 1) {
        crc = ((crc & 0x80000000) ? ((crc << 1) ^ OGG_CRC_POLYNOMIAL) : (crc << 1)) >>> 0;
      }
    }
    return crc >>> 0;
  }

  function buildPage(packets, { headerType, granulePosition, serial, sequence }) {
    const lacingValues = packets.flatMap((packet) => packetLacing(packet.length));
    if (lacingValues.length > 255) throw new Error("Too many Ogg lacing segments in one page");
    const body = concatBytes(packets);
    const page = new Uint8Array(27 + lacingValues.length + body.length);
    page.set(OGG_CAPTURE, 0);
    page[4] = 0;
    page[5] = headerType;
    const view = new DataView(page.buffer);
    writeUint64LE(view, 6, granulePosition);
    view.setUint32(14, serial >>> 0, true);
    view.setUint32(18, sequence >>> 0, true);
    view.setUint32(22, 0, true);
    page[26] = lacingValues.length;
    page.set(lacingValues, 27);
    page.set(body, 27 + lacingValues.length);
    view.setUint32(22, oggCrc(page), true);
    return page;
  }

  function buildOgg(packets, { packetsPerPage = 50, serial = 0x4845524d } = {}) {
    if (packets.length < 3) throw new Error("Opus Ogg stream must include headers and audio");
    const pages = [];
    let sequence = 0;
    pages.push(buildPage([packets[0]], {
      headerType: 2,
      granulePosition: 0n,
      serial,
      sequence: sequence++,
    }));
    pages.push(buildPage([packets[1]], {
      headerType: 0,
      granulePosition: 0n,
      serial,
      sequence: sequence++,
    }));

    const audioPackets = packets.slice(2);
    let granulePosition = 0n;
    for (let index = 0; index < audioPackets.length; index += packetsPerPage) {
      const group = audioPackets.slice(index, index + packetsPerPage);
      for (const packet of group) granulePosition += BigInt(opusPacketSamples(packet));
      const finalPage = index + group.length >= audioPackets.length;
      pages.push(buildPage(group, {
        headerType: finalPage ? 4 : 0,
        granulePosition,
        serial,
        sequence: sequence++,
      }));
    }
    return concatBytes(pages);
  }

  function remuxOgg(input) {
    const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
    const pages = parseOggPages(bytes);
    const serial = pages[0]?.serial ?? 0x4845524d;
    const packets = parseOggPackets(bytes);
    const nonEmptyAudioPackets = packets.slice(2).filter((packet) => packet.length > 0);
    return buildOgg([packets[0], packets[1], ...nonEmptyAudioPackets], {
      packetsPerPage: 50,
      serial,
    });
  }

  async function remuxBlob(blob) {
    const remuxed = remuxOgg(new Uint8Array(await blob.arrayBuffer()));
    return new Blob([remuxed], { type: "audio/ogg;codecs=opus" });
  }

  globalThis.HermesOggRemux = Object.freeze({
    buildOgg,
    parseOggPages,
    parseOggPackets,
    remuxBlob,
    remuxOgg,
  });
})();
