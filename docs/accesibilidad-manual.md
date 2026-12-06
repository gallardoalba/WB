# Manual accessibility review

The axe suite covers automated barriers, but WCAG 2.2 AA requires checks that no tool can prove on its own. This list separates what has been checked from what is still pending.

## Automated

- [x] axe on the home page, catalogue, work page, readers, sign-in, help, barrierefreiheit, what's new, status, newsletter, metadata report and saved searches.
- [x] Type and text-field budget of at least 16 px.
- [x] `prefers-reduced-motion` in the axe suite.

## Manual, pending

- [ ] Full keyboard path: publish, search, request, cancel, report and manage alerts.
- [ ] Visible focus and logical order in dialogs, errors and panels that open.
- [ ] NVDA on Windows and VoiceOver on macOS/iOS.
- [ ] 200 % and 400 % zoom without loss of content or unexpected horizontal scrolling.
- [ ] Real contrast of disabled states, notices and errors.
- [ ] Dynamic announcements with `aria-live` in results, filters and save messages.
- [ ] Review on a slow network and an intermittent connection.
- [ ] Tests with real users and a log of findings with date, task and result.

## Log

Every manual pass must record: date, review, browser/system, screen reader, tasks, findings, open issues and whether it is considered blocking. Critical findings are linked from the public accessibility statement.
