# TopRouter CLI

Launcher package that starts and manages a TopRouter server from the terminal. It is **not published to npm** and there is no published Docker image, so build it from this repository.

```bash
git clone https://github.com/rofiqcp/toprouter.git
cd toprouter
npm install
npm --prefix cli install
npm run cli:pack            # writes toprouter-<version>.tgz to the repository root
npm install -g ./toprouter-*.tgz
toprouter
```

TopRouter stores its data in PostgreSQL, so set `DATABASE_URL` before starting it.

For server deployment, Docker, configuration and features, see the [main README](https://github.com/rofiqcp/toprouter#readme).

## License

MIT, see [LICENSE](https://github.com/rofiqcp/toprouter/blob/main/LICENSE).
