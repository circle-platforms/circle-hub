---
name: html-format
description: Read a general HTML document and parse its block boxes and links, giving a canonical block selector and a verbatim quotation; do not judge a work role.
---

# HTML read

Gives the block-box structure of a general HTML document, block selectors (`b/<k>`, `b/<a>-<b>`), link selectors (`a/<k>`) and a quotation of the original. It does not judge a work role. An administrator installs it. A work pack declares the dependency and the run locks the pack digest. A format that does not hold returns a structured parse failure. It does not guess and it does not classify the body.
