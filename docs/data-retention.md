# Data retention

| Data | Retention | Notes |
|---|---|---|
| Sessions | until expiry | purged during maintenance |
| Read notifications | 90 days | unread, 180 |
| Activity events | 180 days | aggregated for metrics |
| Resolved reports | 1 year | moderation audit stored separately |
| Resolved appeals | 2 years | free text |
| Moderation audit | 730 days | configurable |
| Searches with no results | 180 days | normalised text up to 60 characters, day and counter; email, phone and URL are discarded; may contain proper names; no user or IP; `purgeSearchMisses(180)` |
| Newsletter subscriptions | unsubscribed: 1 year; pending with a token expired more than 90 days ago; confirmed: until unsubscribe | `purgeNewsletterSubscriptions()` in the maintenance cron |
| Pending emails | according to the queue | purged on delivery or failure |
| Backups | according to host policy | encrypted and off-server |

Any change must be reflected in `/datenschutz` and in the code.
