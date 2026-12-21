# Reporting a security problem

[中文](SECURITY.md) · [Privacy and data use](docs/privacy.en.md) · [Contributing](CONTRIBUTING.en.md)

If a credential was exposed, revoke or rotate it with the issuing service first.

Use [Security → Report a vulnerability](https://github.com/jadense-ai/jadense-in-zotero/security/advisories/new) if private reporting is enabled. Otherwise, request a private contact through [Jadense support](https://jadense.cn/). Keep sensitive details out of public issues, discussions and pull requests.

Include the affected plugin, Zotero and OS versions, the impact, and minimal steps using synthetic data, a disposable Zotero profile and simulated credentials. Remove identifying names, private endpoints, tokens, file paths and document contents. Never attach a Zotero profile, preferences file, local database, complete log, request body or environment file.

## How the client handles data

The repository contains client code, prompts and API adapters. Provider credentials and service-side authorization are managed separately. A plugin identifier or a prompt is public information.

- Confirm the destination URL before adding a provider key. BYOK requests go directly to the selected endpoint. Other enabled features can still contact Jadense or external services.
- The plugin uses Zotero’s credential manager for supported secrets. When a cloud OCR credential cannot be persisted, it stays in the session. Changing the OCR destination requires fresh confirmation.
- Chat history and recovery records can contain paper excerpts, images, prompts and answers. Protect the profile and backups. WebDAV readers with access to the chosen directory can read synchronized records.
- The optional product improvement program starts disabled. Its preview shows the sample that would be sent. Turning it off clears the local installation identifier.

For data flows by feature and the limits of local processing, read the [privacy guide](docs/privacy.en.md).
