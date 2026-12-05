(() => {
  "use strict";


  function notifyAssetsLoaded(targetWindow, extensionBaseUrl) {
    targetWindow.postMessage({
      source: "hermes-vmsg",
      cmd: "assets-loaded",
      extensionBaseUrl,
    }, "*");
  }

  globalThis.__hermesVmsgBootstrap = Object.freeze({
    notifyAssetsLoaded,
  });
})();
