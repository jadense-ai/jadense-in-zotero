# Privacy and data use

[中文](privacy.md) · [Service setup](usage-guide.en.md) · [Report a security problem](../SECURITY.en.md)

## Local MCP

MCP starts disabled. An authorized client can read the entire personal library and explicitly selected groups. Full access allows automatic reversible edits. Loopback limits the connection to this machine. A client can still forward returned documents to its own cloud model. Revocation prevents future access and cannot recall previously delivered content or charges.

Protect the profile and backups like the library. MCP stores token digests, grants, limited activity logs, indexed material, evidence locations, task parameters, dispatched results and undo snapshots. See [local MCP privacy and recovery](local-mcp.en.md#privacy-and-recovery).

An interface language change is local. It does not select a server, change your account region, translate old records or send your library for translation. Before working with an unpublished paper, check the service assigned to the feature you plan to use.

| Action | Where the data goes |
| --- | --- |
| Read a text PDF or run an offline example | The document or synthetic sample is processed locally. |
| Use local OCR or PDF layout | Recognition and layout run on the computer. Setup may download software, models and fonts. Sending recognized text to a translator is a separate action. |
| Translate online, including a keyless translation | The selected service receives the text and language pair. Use a local service if the text must stay on your machine. |
| Use your own model key | The configured endpoint receives the request, including the prompt and any supplied context, passages, images or files. Credentials are sent to that endpoint. |
| Use a Jadense model or a subscription | Requests go through the selected account service. The authorized subscription route sends the request to its provider. Check your provider's usage and retention terms. |
| Use cloud OCR | On confirmation, the selected OCR service receives the relevant PDF or page images. Check the destination and cost before accepting. |
| Discover or organize papers | Scholarly services receive search terms or citation metadata. Screening, classification and reviews use the assigned model and may include interests, metadata, abstracts, tags or collection paths. |
| Upload to Jadense | Selected metadata, and PDFs when enabled, are sent to the authorized account. Inspect the upload preview first. |

## Local records

The Zotero profile can contain settings, chat and analysis history, work in progress, cached passages, images and diagnostic records. A recovery snapshot may contain a request body. The plugin uses Zotero's login manager for supported credentials. Keep backups and profiles private.

An account connection, update check or model listing can make network requests independently of the current paper. Choosing BYOK applies to that model route. Disconnect unused services and review scheduled tasks separately.

<a id="webdav"></a>
## WebDAV

Sync is optional and off by default. New spaces use HTTPS. The plugin stores readable records on the server. Anyone with access to the directory may see conversation text, titles, document references, custom commands and the Zotero user number. Choose a private location and restrict access. Old revisions can remain after ordinary deletion. Server retention policies apply.

## Product improvement

Participation is optional and off by default. The settings panel lets you preview a local sample. When enabled, reports can include an installation identifier, app versions, platform, interface locale, feature counts, outcomes, time buckets, engine readiness and sanitized error details. The payload excludes paper text, prompts, translations, model names, credentials and personal file paths. Disabling participation clears the local identifier.

## Getting help

Share a minimal synthetic example. Remove account identifiers, keys, private URLs, manuscript text, filenames and paths from screenshots and diagnostics. For credential exposure, revoke the affected credential with its issuer and use the [private reporting route](../SECURITY.en.md).
