# Decisions needed from the maintainer

Each item lists options and a recommendation. Nothing here has been decided or done on the maintainer's behalf. Work that does not depend on these items continues.

## D1. Remove `files.zip` from the repository root

It holds 8 site files (logos, favicon, an old `index.html` and `site.css`), no secrets. Options: (a) delete it in a normal commit, (b) keep it. Recommendation: (a). History does not need cleaning.

## D2. Install guide default for PyTorch

The default `pip install` on Linux pulls CUDA PyTorch (5.5 GB environment). The CPU wheel gives the same result in a 1.1 GB environment. Options: (a) make the CPU index the documented default, (b) keep the default and mention CPU as an option. Recommendation: (a), because the project is CPU-only by design.

## D3. Account hygiene (added in M1)

See the checklist that M1 adds below this line.
