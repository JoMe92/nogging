"""Inline image data removal for Console chat transcript lines (TASK-AJD-001).

A byte-level transformation, applied to a transcript line before it is parsed: the base64 data of
image blocks is dropped so a line made large by images fits the reader's line bound. Line size
limits and image counts stay with the reader in ``console_api_chat``.
"""

from __future__ import annotations

import re

# The inline data of an image block: a base64 ``data`` value (Claude ``source.data``, Pi ``data``)
# or a ``data:image/…;base64,`` URL (Codex ``image_url`` and ``images``). Each pattern is one
# run of one class or an escaped slash, which never overlap, so the scan is linear in the line.
_IMAGE_DATA = re.compile(rb'("data"\s*:\s*)"(?:[A-Za-z0-9+/=]|\\/){64,}"')
_IMAGE_URL = re.compile(rb'"data:image/[A-Za-z0-9.+-]{1,40};base64,(?:[A-Za-z0-9+/=]|\\/)*"')


def strip_image_data(line: bytes) -> bytes:
    """The line without the inline data of its image blocks, by one linear scan."""
    return _IMAGE_URL.sub(b'"data:image/x;base64,"', _IMAGE_DATA.sub(rb'\1""', line))
