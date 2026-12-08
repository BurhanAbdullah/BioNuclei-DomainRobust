.PHONY: install install-dev test lint doctor demo stamp

install:            ## CPU-only install, about 1 GB
	python -m pip install --upgrade pip setuptools
	python -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
	python -m pip install -e .

install-dev: install ## Everything needed to run the full test suite
	python -m pip install -e '.[test,web,dev]' imagecodecs playwright pre-commit
	pre-commit install

test:               ## Lint and every test (Python, Node, browser)
	./scripts/test.sh

lint:
	ruff check .

doctor:
	bionuclei doctor

demo:
	bionuclei demo

stamp:              ## Refresh fingerprinted asset URLs after editing docs/assets
	python scripts/stamp_assets.py
