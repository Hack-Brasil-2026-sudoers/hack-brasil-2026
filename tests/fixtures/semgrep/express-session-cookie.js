const session = require("express-session");
const unrelated = require("another-middleware");

session({
  resave: false,
  cookie: {
    // ruleid: express-session-cookie-secure-disabled
    secure: false,
    httpOnly: true,
  },
});

// ruleid: express-session-cookie-httponly-disabled
require("express-session")({ cookie: { httpOnly: false } });
// ok: express-session-cookie-secure-disabled, express-session-cookie-httponly-disabled
session({ cookie: { secure: true, httpOnly: true } });
// ok: express-session-cookie-secure-disabled, express-session-cookie-httponly-disabled
unrelated({ cookie: { secure: false, httpOnly: false } });
