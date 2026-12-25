# Parse sizes such as "1.5 KB"

Please add `pantry.sizes.parse_size(text)`, returning a whole number of bytes.

- The number may have decimals (`1.5kb` is 1536); the result is cut down to whole bytes.
- The unit is `B`, `KB`, `MB` or `GB`, in any letter case, optionally after a space. A KB is 1024
  bytes, an MB 1024 KB, a GB 1024 MB. A number with no unit counts as bytes.
- Surrounding whitespace is ignored. Anything else raises `ValueError`: an empty string, a unit
  with no number, a negative number, a unit we do not support such as `TB`, or text that is not a
  number.

Add tests next to the others.
