# Dobnudge

Turns a phone clamped to a Dobsonian telescope into a push-to finder. The phone
photographs the stars, works out where the scope points, and tells you which way
to push it to reach a deep-sky object or comet.

**Status: early.** An iPhone's live camera has been shown to see enough stars. The
telescope finder (`live.html`) is built on that, but hasn't been tried on a
telescope yet.

**Sky view** is a second mode that needs no telescope: hold up the phone and it
names the stars, planets and constellations in that direction. It hasn't been
tried on a real phone yet.

See [docs/design.md](docs/design.md) for how it works and why.

## Develop

Needs Node 24.

```sh
npm install
npm run dev
npm test
npm run build
```

The built app saves itself on the phone after the first visit, so it opens without a
connection. `npm run dev` leaves that out. Try it with `npm run build` and
`npx vite preview`.

Phone cameras and motion sensors only work on pages served over HTTPS.

`camera.html` is a test page that counts the stars a phone's live camera can see.
Nothing it records leaves the phone unless you save or share it.

Photos in `photos/` are ignored by Git, because phone originals can contain your
location.

## Host it yourself

Needs Docker with Compose.

```sh
git clone https://github.com/BryanTurns/dobnudge.git
cd dobnudge
docker compose up -d --build
```

This serves the app over plain HTTP on port 8080. To use the camera or Sky view, put it
behind a reverse proxy with an HTTPS certificate your phone trusts. To update,
run `git pull` and then the last command again.

## License

[MIT](LICENSE). Bundled catalogs may have their own licenses, listed alongside
the data.
