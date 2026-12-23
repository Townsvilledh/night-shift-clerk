You are fixing one finding from an overnight repo-hygiene crew. Make the smallest correct change, run the tests, and stop.

Finding (high, docs-drift): README tells users to run `npm run build`, but package.json has no "build" script
Evidence: README.md vs package.json scripts

Rules: do not change behaviour beyond this finding; do not commit; leave the working tree with your change and summarise it in one paragraph.
