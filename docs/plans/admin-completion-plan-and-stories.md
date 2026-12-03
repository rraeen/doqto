# Admin: plan to finish the module

Written 3 Dec 2026. Level of control: staff can view, plus a few safe actions. Each action needs a reason and writes an audit row.

## Rules for every story

- Every route names one platform permission and is listed in the route, isolation and public-route specs.
- A person limited to zones sees and acts only inside them.
- Patient phone and name are masked unless the role allows them; each reveal is logged.
- No clinical information, visit codes, message secrets or provider keys on any screen or response.
- English and Hindi. Loading, empty and error states. Tests first.

## Stories

| ID | Story | Acceptance | Permission | Size |
|---|---|---|---|---|
| AD-01 | Doctors list and detail | Search by name, city or phone owner; filter by status; paged. Detail shows profile, verification status, places and booking counts. Suspend and restore with a reason: a suspended doctor leaves public search and takes no new bookings; existing bookings are not cancelled. | `providers.read`, `providers.suspend` | M |
| AD-02 | Clinics list and detail | As AD-01 for hospitals and clinics, with linked doctors. | `providers.read`, `providers.suspend` | M |
| AD-03 | Doctor bookings oversight | List filtered by doctor, status and day; detail with status history and payment state. Cancel a stuck upcoming booking with a reason: the booking fee is refunded in full through the existing refund path and the patient is told. | `orders.read`, `orders.cancel` | M |
| AD-04 | Payments and refunds | Appointment payments filtered by status and day, with totals; detail with gateway references and refund. Owed refunds are listed first and can be retried; a retry can never refund twice or more than was paid. | `payments.read`; retry needs `settlements.manage` | M |
| AD-05 | Notifications monitor | Counts by status and channel; list of failed and stuck messages with template, attempts and last error. Phone masked, parameters and sealed content never returned. Retry a failed message once per press, without creating a duplicate. | `settings.manage` | M |
| AD-06 | Platform settings | Read-only status of provider mode and feature switches (no secrets). Editable business values only where the code can safely read them from the database, starting with the patient support phone and email and the payment hold windows; each with limits, history and a fallback to the current configuration. | `settings.manage` | L |
| AD-07 | Dashboard provider totals | The four provider cards show real counts, limited to the person's zones. | `reports.totals` | S |
| AD-08 | Browser check of the admin console | Authenticator sign-in, team invite, zone-limited login, delivery person, and every screen above plus the new lab screens, against a local demo stack. Findings fixed or listed. | none | M |

## Order

AD-01, AD-04, AD-05 first; then AD-02, AD-03, AD-07; then AD-06; AD-08 last.

## Not in this plan (owner decisions)

Lab PIN code field for zones, IP allow-list, editing provider profiles or bookings, partial refunds, changing live switches from the screen.
