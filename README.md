# Animals-Grey

Channel Critters is a static UI prototype: every outreach channel is its own animal. Pages are plain HTML, CSS, SVG, and JavaScript. There is no backend, build step, or package install.

## Open it

Open `index.html` in a browser, or serve the folder and visit the hub:

```bash
python3 -m http.server 8000
```

Then go to [http://localhost:8000/](http://localhost:8000/). From the hub you can pick a channel, open a campaign page, or start Critter Jam.

## Critter Jam

`jam.html` is a 16-step beat sequencer. The six channel critters are the band:

- Apollo the Ape (LinkedIn) plays kick
- Biscuit the Rabbit (Email) plays snare
- Slinky the Snake (AgentMail) plays shaker / hi-hat
- Pip the Bird (Twitter / X) plays a high chirp
- Rusty the Fox (Reddit) plays a bass pluck
- Mochi the Cat (SMS) plays a soft mew

Use Play/Stop, tempo (60–180 BPM), per-critter mute, Clear, Randomize, and the preset beats. **Copy link** stores the pattern, tempo, and mutes in the URL hash so a shared link restores the same jam. Sounds are synthesized with the Web Audio API after you press Play.
