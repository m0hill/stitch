# Stitch

Make every change a clean break. When a name, stored format, message shape or API changes,
update every caller and delete the old one in the same change. Stitch has no users yet, so data
saved by an older version may simply stop working.

Say things in code: names, types, small functions. Write a comment only for what the code can't show,
starting with `WHY:` (an outside fact, or the reason for a choice) or `SAFETY:` (why a type assertion
holds). `stitch/no-unjustified-comments` (lint/index.ts) rejects every other comment except tool directives.
