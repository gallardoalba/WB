# Subprocessors and providers

| Provider | Function | Data | Contract | Alternative |
|---|---|---|---|---|
| Hosting/VPS | execution | database and traffic | per operator | container + volume |
| Brevo or email webhook | email delivery | address, subject and text | provider DPA | own webhook |
| Open Library / DNB | ISBN metadata | ISBN and query | public API | manual entry |
| GitHub | code and releases | code and artefacts | terms of service | self-hosted |
| Mastodon | communication | public content | instance terms | own RSS |

No E2E messages or inbox data are sent to any provider. Review this register on every provider change.
