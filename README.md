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

The first version focuses on Python code and also checks npm dependencies in JavaScript and TypeScript projects. It looks for common risks in Python code, known vulnerabilities in dependencies, exposed credentials, and insecure settings. Each report shows the scope of the analysis and any checks that could not be completed.

## Project links

- [Presentation site](website/)
- [Demo information](demo-front/README.md)
- [Local setup and technical guide](markdown/RUNNING.md)
