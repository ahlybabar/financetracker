(function () {
  'use strict';

  function registerServiceWorkerIfSupported() {
    if (!('serviceWorker' in navigator)) return;
    const isSecureOrigin =
      window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';

    if (!isSecureOrigin) return;

    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./service-worker.js').catch(() => {
        // Offline shell caching is optional; ignore registration failures silently.
      });
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const controller = window.OurFinances.ui.createAppController();
    window.OurFinances.app = controller;
    controller.init();
    registerServiceWorkerIfSupported();
  });
})();
