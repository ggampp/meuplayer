(function () {
  try {
    var env = Object.assign({}, window.wrappedJSObject.__MEUPLAYER_ENV || {}, {
      isElectron: false,
      isAndroidTv: true,
      platform: 'android-tv',
      version: '1.2.0'
    });
    window.wrappedJSObject.__MEUPLAYER_ENV = cloneInto(env, window);
    window.wrappedJSObject.__MEUPLAYER_TV = true;
  } catch (e) {}
})();
