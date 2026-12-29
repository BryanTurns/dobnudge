# Dobnudge

Turns a phone clamped to a Dobsonian telescope into a push-to finder. The phone
photographs the stars, works out where the scope points, and tells you which way
to push it to reach a deep-sky object or comet.

**Status: early. There is nothing to use at the telescope yet.** Whether a phone
browser can see enough stars is still being tested.

See [docs/design.md](docs/design.md) for how it works and why.

## Develop

Needs Node 24.

```sh
npm install
npm run dev
npm test
npm run build
```

Phone cameras only work on pages served over HTTPS.

`camera.html` is a test page that counts the stars a phone's live camera can see.
Nothing it records leaves the phone unless you save or share it.

Photos in `photos/` are ignored by Git, because phone originals can contain your
location.

## License

[MIT](LICENSE). Bundled catalogs may have their own licenses, listed alongside
the data.
