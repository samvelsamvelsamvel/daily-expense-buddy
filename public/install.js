(function () {
  var ua = navigator.userAgent || '';
  var isStandalone =
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    navigator.standalone === true;
  var isInApp = /Instagram|FBAN|FBAV|FB_IAB|FB4A|Messenger|WhatsApp|Line\/|Twitter|Snapchat/i.test(ua);
  var isIOS = /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var isAndroid = /Android/i.test(ua);
  var platform = isInApp ? 'inapp' : isIOS ? 'ios' : isAndroid ? 'android' : 'desktop';

  var btn = document.getElementById('install-btn');
  var note = document.getElementById('note');
  var steps = document.querySelector('[data-platform="' + platform + '"]');
  if (steps) steps.classList.remove('hidden');

  function showInstalled() {
    document.getElementById('install-box').classList.add('hidden');
    if (steps) steps.classList.add('hidden');
    document.getElementById('installed-box').classList.remove('hidden');
  }
  if (isStandalone) showInstalled();
  window.addEventListener('appinstalled', showInstalled);

  if (platform === 'ios') {
    btn.textContent = '📲 Show me how to install';
    note.textContent = 'Apple needs 3 taps — see the simple steps below 👇';
  } else if (platform === 'inapp') {
    btn.textContent = '🌐 First open in browser';
    note.textContent = 'Instagram / Facebook cannot install apps directly — one small step first 👇';
  }

  var deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferredPrompt = e;
    if (platform === 'android' || platform === 'desktop') {
      btn.textContent = '📲 Install App';
      note.textContent = 'Tap the button — one tap and it installs 🎉';
    }
  });

  btn.addEventListener('click', function () {
    if (deferredPrompt) {
      var promptEvent = deferredPrompt;
      deferredPrompt = null;
      promptEvent.prompt();
      if (promptEvent.userChoice) {
        promptEvent.userChoice.then(function (choice) {
          if (choice && choice.outcome === 'accepted') {
            note.textContent = 'Installing… check your home screen 🎉';
          } else {
            note.textContent = 'No problem — you can install anytime with the steps below 👇';
          }
        }).catch(function () {});
      }
      return;
    }
    if (steps) steps.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (platform === 'android' || platform === 'desktop') {
      note.textContent = 'Follow the simple steps below 👇';
    }
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () {});
    });
  }
})();
