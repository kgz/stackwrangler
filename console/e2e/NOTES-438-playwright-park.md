# Playwright park — #438 Network Firewall console

Gate busy: `awsl-wt-778` holds LocalEmu on `:4566` / `:8333` during this delivery.

Parked (not landed in this PR):
- `network-firewall-*.spec.ts` list/detail chrome asserts against LocalEmu NFW resources

Unpark when the e2e gate is free: seed via `smokes/networking/network-firewall-fms-smoke.sh` (`AWSBOX_NFW_KEEP=1`), then assert tables `nfw-firewalls-table` / `nfw-policies-table` / `nfw-rule-groups-table` and dead Create buttons.
