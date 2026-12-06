# Service inventory

| Service | Use | Owner | Exit plan |
|---|---|---|---|
| Hosting/VPS | runs the application | operations | portable image and SQLite |
| Email (Brevo or webhook) | verification and notices | operations | alternative webhook |
| Open Library/DNB | ISBN metadata | operations | manual entry |
| Mastodon | communication | community | own RSS/feed |
| Encrypted backups | recovery | operations | tested restore |
| First-party analytics | aggregated metrics | operations | delete and disable |

Every critical service must have a documented alternative.
