from flask import Flask

app = Flask(__name__)
# ruleid: flask-session-cookie-secure-disabled
app.config["SESSION_COOKIE_SECURE"] = False
# ruleid: flask-session-cookie-httponly-disabled
app.config.update(TESTING=False, SESSION_COOKIE_HTTPONLY=False)

secure_app = Flask(__name__)
# ok: flask-session-cookie-secure-disabled
secure_app.config["SESSION_COOKIE_SECURE"] = True
# ok: flask-session-cookie-httponly-disabled
secure_app.config.update(SESSION_COOKIE_HTTPONLY=True)

other = object()
# ok: flask-session-cookie-secure-disabled
other.config["SESSION_COOKIE_SECURE"] = False
