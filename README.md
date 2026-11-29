<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="demo-front/assets/brand/logo-horizontal.svg">
    <img src="demo-front/assets/brand/logo-monochrome-black.svg" alt="CyberCheck" width="280">
  </picture>
</h1>

**Sudoers · Hack Brasil 2026 · Cybersecurity**

CyberCheck helps independent developers and small teams find potential security issues and decide what to fix first.

## Why we built it

Small teams often handle security alongside feature work. Alerts about a library, a credential, or a piece of code can come from different places, leaving developers to work out which ones need attention and how to address them.

## How it helps

Connect GitHub and choose a repository you're authorized to assess. CyberCheck brings findings into one report, with a priority, the evidence behind the alert, and a suggested next step. After making a change, you can run another analysis to see what changed.

## What the MVP covers

The first version checks common risks in Python code and selected TLS and session cookie settings in JavaScript and TypeScript projects. It also looks for known vulnerabilities in Python and npm dependencies and for exposed credentials. Each report shows the scope of the analysis and any checks that could not be completed.

## Links

- [Presentation site](https://hack-brasil-2026-sudoers.github.io/hack-brasil-2026/)
- [Live demo](https://cybercheck.up.railway.app/app)

## License

The CyberCheck prototype's original source code is available under the [MIT License](LICENSE). Third-party components retain their own licenses. The license grant excludes the CyberCheck name and logo. See [third-party notices](THIRD_PARTY_NOTICES.md).
