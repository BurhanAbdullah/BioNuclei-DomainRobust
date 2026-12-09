# Decisions needed from the maintainer

Each item lists options and a recommendation. Nothing here has been decided or done on the maintainer's behalf. Work that does not depend on these items continues.

## D1. Remove `files.zip` from the repository root

It holds 8 site files (logos, favicon, an old `index.html` and `site.css`), no secrets. Options: (a) delete it in a normal commit, (b) keep it. Recommendation: (a). History does not need cleaning.

## D2. Install guide default for PyTorch

The default `pip install` on Linux pulls CUDA PyTorch (5.5 GB environment). The CPU wheel gives the same result in a 1.1 GB environment. Options: (a) make the CPU index the documented default, (b) keep the default and mention CPU as an option. Recommendation: (a), because the project is CPU-only by design.

## D3. Account hygiene checklist (only you can do these)

- [ ] Two-factor authentication on GitHub, Render and the email account behind them.
- [ ] Branch protection on `main`: require pull requests, require the `tests` and `Security checks` workflows to pass, block force pushes and deletion.
- [ ] Required reviews: at least one approving review once a second maintainer has write access.
- [ ] Signed commits: optional. Recommended once both maintainers have signing keys.
- [ ] Admin rights: list who has admin on the GitHub repository and the Render account. Keep it to the two founders.
- [ ] Turn on the Dependency graph (Settings, Code security). The new Dependency review check needs it.
- [ ] In Supabase, confirm row-level security is on for every table. The site's publishable key is public by design, so row-level security is what protects the data.
- [ ] Turn on GitHub private vulnerability reporting (SECURITY.md relies on it), secret scanning and push protection (Settings, Code security).
- [ ] Delete the stale branches `ci/baseline-memory-check`, `ci/bisect-a`, `ci/bisect-b`, `ci/bisect-c` (diagnostic only, their PRs are closed).

## D4. Monthly cost cap and alert on Render

The server cannot set its own spending limit. Options: (a) keep the fixed-price plan and turn on Render's billing notifications, (b) move to a usage-based plan with a hard cap. Recommendation: (a). Decide the alert threshold.

## D5. Legal review of the privacy policy and terms of use

Drafts are in `docs/legal/`. They state facts about the service and are marked as drafts. They need a lawyer before publication. Also needed: who is the data controller, which law applies, and a contact address.

## D6. Independent security test

Recommended before any paid or heavily advertised launch. Published guides give USD 5,000 to 30,000 for one web application. This costs money, so it is your call.

## D7. IP model, ownership and trademark

Options and a recommendation are in `docs/IP_STRATEGY.md` (recommendation: open core, after ownership is settled in writing and employer IP rules are checked, plus a DCO for contributions now). Trademark registration for "BioNuclei" is optional and costs money.

## D8. Affiliation in CITATION.cff

The brief describes BioNuclei as independent of any institution, but `CITATION.cff` lists "SRM University Delhi-NCR" as the author's affiliation. Options: (a) keep it, (b) remove it, (c) keep it and add a note that the project is independent. This touches IP (D7), so decide them together. Nothing was changed.

## D9. Signing key for result bundles

Generate it with `scripts/make_signing_key.py`, set `BIONUCLEI_SIGNING_KEY` on Render, commit the public key (`docs/SIGNED_RESULTS.md`). Until then bundles stay unsigned.

## D10. First PyPI release

The package is ready to publish as `bionuclei` (the name is free on PyPI and TestPyPI as of 9 December 2026). Publishing is public and permanent for that version number. Steps are in `docs/RELEASING.md`: add the trusted publisher on PyPI, create the `pypi` environment on GitHub, then push tag `v0.1.0`. Recommendation: do it, with yourself as required reviewer on the `pypi` environment. Nothing is published until you do.
