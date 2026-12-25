// Flash Middleware as a replacement for express-flash / connect-flash
// Those packages are unmaintained and have some issues.

// Log only the field names, because the values could contain private data.
const logIfMsgMissing = (type, item) => {
  if (item && typeof item === 'object' && !('msg' in item)) {
    console.error(new Error(`req.flash('${type}') got an object without "msg". The page will show "[object Object]". Object fields: ${JSON.stringify(Object.keys(item))}`));
  }
};

exports.flash = (req, res, next) => {
  if (req.flash) {
    console.warn('Warn: req.flash already registered, skipping duplicate registration.');
    return next();
  }
  req.flash = (...args) => {
    const [type, message] = args;
    const flashMessages = (req.session.flash ||= {});
    if (!type) {
      req.session.flash = {};
      return { ...flashMessages };
    }
    if (args.length === 1) {
      const retrieved = flashMessages[type] || [];
      delete flashMessages[type];
      return retrieved;
    }
    // Ignore empty messages
    if (!message) return flashMessages[type] || [];
    [message].flat().forEach((item) => logIfMsgMissing(type, item));
    if (Array.isArray(message)) {
      if (message.length) (flashMessages[type] ||= []).push(...message);
      return flashMessages[type]?.length ?? 0;
    }
    const arr = (flashMessages[type] ||= []);
    arr.push(message);
    return arr;
  };
  res.render = ((r) =>
    function (...args) {
      // Retrieve and clear all flash messages for this render
      const raw = req.flash();

      // Views expect every message to be an object with msg
      const messages = {};
      for (const [type, list] of Object.entries(raw)) {
        messages[type] = list.map((item) => (item && typeof item === 'object' && 'msg' in item ? item : { msg: String(item) }));
      }

      res.locals.messages = messages;
      return r.apply(this, args);
    })(res.render);
  next();
};
