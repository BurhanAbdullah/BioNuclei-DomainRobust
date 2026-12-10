"""BioNuclei-DomainRobust research package."""

try:
    from ._version import version as __version__
except ImportError:  # running from a source tree that was never installed
    __version__ = "0.1.0"
