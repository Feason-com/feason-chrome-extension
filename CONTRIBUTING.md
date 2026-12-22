# Contributing

This repository is the source of truth for the Feason Chrome extension. Land extension changes here. The `chrome-extension/` directory and `scripts/package-chrome-extension.mjs` in [Feason-com/feason](https://github.com/Feason-com/feason) are a mirror: after a change to `extension/` or the packaging script reaches `main`, the sync workflow opens or updates a pull request there. Do not edit the mirror copy by hand.

Focused bug fixes, accessibility improvements, tests, and documentation updates are welcome. Keep fixtures synthetic and do not add credentials, production responses, user content, telemetry, broad host permissions, or new browser permissions without a clear security and privacy justification.

Run `npm test` before opening a pull request.
