# e2e-test-framework

Runs every microservice on its latest published build, except the one a pull request changes, which runs the PR's build. Then it tests them together.

The system under test is a small web shop in [`services/`](services/README.md). Everything else in this repo is the test environment.

Work in progress.
