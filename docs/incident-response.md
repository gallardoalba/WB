# Incident runbook

1. **Detect and confirm.** Health, errors, backups or an external report. Open a private channel.
2. **Contain.** Revoke tokens, close sessions, pause cron, isolate the service if there are signs of access.
3. **Preserve.** Copy logs and the database before destructive changes. Do not delete evidence.
4. **Communicate.** Internal notice and, if personal data is affected, assess GDPR obligations.
5. **Recover.** Restore a verified backup, deploy the signed image and check health.
6. **Learn.** Blameless postmortem, actions with owner and date.

Contact: security@wanderbibliothek.org. Do not use public channels for exploitable details.
