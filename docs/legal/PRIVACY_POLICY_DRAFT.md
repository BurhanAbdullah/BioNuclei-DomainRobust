# Privacy policy (DRAFT, needs legal review)

> This is a plain-language draft that states how the service works today. It is not legal advice and has not been reviewed by a lawyer. It must be reviewed before it is published as a policy. Who the data controller is, and which law applies, are open decisions (`docs/DECISIONS_NEEDED.md`).

## Image Studio (in your browser)

Images you open in the Image Studio are processed on your own computer. They are not uploaded. The only exception is when you press the button that sends an image to the BioNuclei server for segmentation. The page tells you before that happens.

## Analysis server

When you upload an image for analysis:

- The original file is deleted when processing ends.
- Results (masks, measurements, reports) are kept for 1 hour so you can download them, then deleted. You can delete them earlier.
- Results and the file name you uploaded are stored encrypted, with a key that belongs to your job only. When the job is deleted or expires, its key is deleted, so leftover data cannot be read.
- Your images are never used to train models.
- Keeping images for research is switched off. The server refuses requests to keep them.

## Accounts and guests

You can use the server as a guest. A guest receives a random token that identifies its jobs. No name or email is needed.

## Logs

The server's hosting provider (Render) keeps access logs, which include IP addresses. BioNuclei does not log image content or file names on purpose. Retention of provider logs follows the provider's policy.

## Analytics

The site has no analytics, trackers or third-party scripts.

## Contact

To be decided by the maintainer.
