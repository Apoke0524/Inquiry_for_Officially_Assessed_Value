(() => {
  'use strict';

  // Only the opt-in flag persists. A reminder belongs to the live tab that
  // holds the pending form, never to a URL opened in a new tab.
  const preference = 'pingtung.verify-notifications.v1';
  function create({win, doc, tab, focusAnswer, onState}) {
    const originalTitle = doc.title;
    let optedIn = false, requesting = false, waiting, current, message = '';
    try { optedIn = win.localStorage.getItem(preference) === 'on'; } catch {}

    function permission() {
      try {
        if (!win.isSecureContext || typeof win.Notification !== 'function' ||
            typeof win.Notification.requestPermission !== 'function') return 'unsupported';
        return win.Notification.permission;
      } catch { return 'unsupported'; }
    }
    function save(value) {
      optedIn = value;
      try { win.localStorage.setItem(preference, value ? 'on' : 'off'); } catch {}
    }
    function close() {
      const notice = current;
      current = null;
      try { notice?.close(); } catch {}
    }
    function refresh() {
      const state = permission();
      const enabled = optedIn && state === 'granted';
      if (!enabled) close();
      onState({enabled, permission:state, requesting, message});
      return enabled;
    }
    async function enable() {
      if (requesting) return;
      message = '';
      if (permission() === 'default') {
        requesting = true;
        refresh();
        try {
          const choice = await win.Notification.requestPermission();
          if (choice === 'default') message = '尚未允許通知，可稍後再開啟。';
        } catch {
          message = '無法取得通知權限，請檢查瀏覽器的網站設定。';
        } finally { requesting = false; }
      }
      if (permission() === 'granted') save(true);
      refresh();
    }
    function disable() {
      save(false);
      message = '';
      refresh();
    }
    function failed() {
      close();
      message = '通知無法顯示。請檢查瀏覽器與系統通知設定，或留意本分頁。';
      refresh();
    }
    function send(prompt) {
      if (!refresh()) return;
      close();
      try {
        const title = prompt ? '地號小幫手｜請輸入驗證碼' : '地號小幫手｜測試通知';
        const body = prompt
          ? '已完成 '+prompt.done+' / '+prompt.total+' 筆。點此回到原分頁輸入驗證碼，繼續查詢。'
          : '收到這則提醒，表示桌面通知可以正常顯示。';
        const notice = new win.Notification(title, {body, tag:'pt-verify-'+tab, lang:'zh-TW'});
        current = notice;
        notice.onclick = () => {
          if (notice !== current) return;
          close();
          try { win.focus(); } catch {}
          if (prompt && waiting === prompt) focusAnswer();
        };
        notice.onerror = () => { if (notice === current) failed(); };
        notice.onclose = () => { if (notice === current) current = null; };
        message = prompt ? '' : '已送出測試。若沒看到提醒，請檢查系統通知與勿擾模式。';
        refresh();
      } catch { failed(); }
    }
    function checkBackground() {
      if (!waiting) return;
      if (!doc.hidden && doc.hasFocus()) {
        close();
      } else if (!waiting.sent && optedIn && permission() === 'granted') {
        waiting.sent = true;
        send(waiting);
      }
    }
    function clear() {
      waiting = null;
      close();
      doc.title = originalTitle;
    }
    function begin(done, total) {
      clear();
      waiting = {done, total, sent:false};
      doc.title = '等待驗證碼｜'+originalTitle;
      checkBackground();
    }
    win.addEventListener('focus', () => { refresh(); checkBackground(); });
    win.addEventListener('blur', checkBackground);
    doc.addEventListener('visibilitychange', checkBackground);
    win.addEventListener('pagehide', close);
    win.addEventListener('storage', e => {
      if (e.key !== preference && e.key !== null) return;
      optedIn = e.key === preference && e.newValue === 'on';
      message = '';
      refresh();
      checkBackground();
    });
    refresh();
    return {enable, disable, refresh, begin, clear, test:() => send(null)};
  }
  globalThis.VerificationAlerts = Object.freeze({create});
})();
