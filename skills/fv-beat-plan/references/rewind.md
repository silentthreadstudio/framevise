# A rewind: an earlier scene's video inside a later one

1. Make its video: `{{profile.cli.name}} render hook`, then `{{profile.cli.name}} assemble --beat hook`.
2. **Copy** `beats/hook/renders/hook-9x16.mp4` into this scene's folder.
3. Draw it in the page:
   `<video class="clip" id="again" src="hook-9x16.mp4" data-start="0" data-duration="2" data-track-index="1" muted>`

Copy it again whenever that scene changes: nothing warns you.
