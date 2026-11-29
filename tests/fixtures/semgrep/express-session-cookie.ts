import installSession from "express-session";

installSession({
  cookie: {
    // ruleid: express-session-cookie-secure-disabled
    secure: false,
    // ruleid: express-session-cookie-httponly-disabled
    httpOnly: false,
  },
});

// ok: express-session-cookie-secure-disabled, express-session-cookie-httponly-disabled
installSession({ cookie: { secure: true, httpOnly: true } });
// ok: express-session-cookie-secure-disabled
installSession({ cookie: { secure: "auto", httpOnly: true } });
// ok: express-session-cookie-secure-disabled
installSession({ cookie: { secure: process.env.NODE_ENV === "production", httpOnly: true } });
