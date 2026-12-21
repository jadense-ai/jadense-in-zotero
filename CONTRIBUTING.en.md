# Contribute to Jadense in Zotero

[中文](CONTRIBUTING.md) · [Design guide](DESIGN.md) · [Security reports](SECURITY.en.md)

The client builds independently with synthetic fixtures. You can contribute without a Jadense account, private backend, database or environment file. For a bug report, describe a minimal example, expected result and actual result. Include Zotero, plugin and OS versions and the relevant language settings.

<a id="verification"></a>
## Local verification

Use the Node version in [.node-version](.node-version) and the pnpm version in [package.json](package.json). From a clean working copy at the repository root, run the checks relevant to your change.

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm run lint
pnpm run build
```

The build includes type checking, XPI packaging and verification. It replaces generated output in `build/` and `release/zotero/v<version>/`. Keep existing distribution files elsewhere. Use a separate checkout if you already have release artifacts.

For changes that interact with Zotero, use an isolated profile. The smoke harness creates one and runs a local fixture. Supply the Zotero executable and the XPI from your build.

```sh
node scripts/smoke-onboarding.mjs "<Zotero executable>" --xpi "<XPI>" --host-language ja-JP --language system --output reports/onboarding-ja
node scripts/smoke-research.mjs "<Zotero executable>" --xpi "<XPI>" --feature-settings-only --host-language en-US --appearance-language system --restart
```

Check the workflow you changed on the available platform. For a platform-specific change, report OS and CPU architecture, which tests ran in Zotero and which ran only in Node. CI runs automated tests on Linux, Windows and [macOS arm64](https://docs.github.com/en/actions/reference/runners/github-hosted-runners) for pull requests. A passing test suite covers a different scope from a native reader session or an engine installation.

## Languages

The plugin ships English, Simplified Chinese, Traditional Chinese, Japanese and Korean. The interface follows Zotero by default. Unsupported interface languages fall back to English. AI output and translation direction are independent preferences.

- Add a stable message ID in [the English catalog](locale/en-US/ui.json) and translations under the same ID in every locale. Use named placeholders such as `{title}` and pass values at render time. Keep user text, paths and identifiers as data.
- Use `uiText` for the active locale and `formatMessage` when the locale is explicit. Keep language codes in storage. For native menus and extension metadata, update the corresponding Fluent and `_locales` resources.
- The locale registry is [locale/languages.json](locale/languages.json). The UI bundles share [catalogs.ts](src/i18n/catalogs.ts). Tutorial review content lives in each locale’s `demo-reviews.json`. Preserve source quotations and bibliographic identifiers.
- Exercise behavior with synthetic papers. Check language changes after a restart, multiple windows, older saved data and per-paper overrides. Review clarity, keyboard access, theme and text size in the host. Keep automated assertions about behavior and persisted state. Avoid literal-label, source-pattern and pixel comparisons.

## Pull requests

Keep changes focused and summarize behavior, verification, limitations and compatibility. For documentation changes, review links and rendered content. Use a synthetic library for screenshots. Exclude credentials, profiles, personal files, logs, build outputs and installation packages. Leave the version and release records unchanged for ordinary contributions.

Submit only material you have the right to contribute. Original contributions use [Apache-2.0](LICENSE). Preserve third-party notices and the licenses of separately licensed components. Report sensitive issues [privately](SECURITY.en.md).
