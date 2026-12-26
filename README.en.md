# DSH Plugin Doctor 1.0.1

[MITNC-1.0](LICENSE) · [Download v1.0.1](https://github.com/wuwangfanchai/dsh-plugin-doctor/releases/tag/v1.0.1)

[中文](README.md) · [Architecture](ARCHITECTURE.md) · [Agent contract](tool.json)

Check a local DSH tool plugin. The chat tool reads source and configuration only. The CLI adds release checks and optional registration tests.

## Install and ask

Keep the archive at a stable path. Run the command from its directory and restart the selected profile. Replace web with headless if needed.

~~~sh
dsh plugin --profile web add ./dsh-plugin-doctor-1.0.1.tgz
~~~

In a local session, ask the assistant to call `plugin_doctor` with `{"path":"."}`. Report each issue ID, file and suggested next step. Static success does not establish that the package installs or registers.

## Run from source

Use Node 24.22.3. Run these commands at the extracted project root.

~~~sh
npm ci --ignore-scripts
npm test
node src/cli.js . --json
npm pack
node src/cli.js . --archive ./dsh-plugin-doctor-1.0.1.tgz
~~~

For trusted code only, install pnpm 11.28.5 and prepare separate npm project directories containing DSH. Each host receives a fresh temporary profile. This is not an OS sandbox. The check runs plugin code with your account's privileges.

~~~sh
npm install --prefix ../host4 @deepseek-ai/dsh@0.3.0-rc.4
node src/cli.js . --trusted --host ../host4 --archive ./dsh-plugin-doctor-1.0.1.tgz --expect plugin_doctor --out matrix.json
~~~

Repeat `--host` to compare installations. Outputs use a new filename. Exit codes are 0 for pass or warnings, 1 for failed verification, 2 for usage or execution errors. Check each matrix row. An empty matrix means no runtime result. Registration does not verify a tool's business behavior.

## License

Copyright © 2026 wuwangfanchai. This project is source-available under [MIT + No Claude 1.0](LICENSE) (`LicenseRef-MITNC-1.0`). It is neither standard MIT nor OSI open source. Section 2 excludes Anthropic and defined affiliates, and sets conditions for redistribution and independent users. Retain the required notices and restrictions when redistributing. Third-party dependencies retain their own licenses.
