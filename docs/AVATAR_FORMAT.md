# Avatar format

To share an avatar, use **Export**. It saves one `.ezavatar` file (JSON with the images inside) that
anyone can load with **Import**. Hotkeys are left out of exports because they're personal.

On disk, an avatar is just a folder: an `avatar.json` plus images. Zip the folder to share it.

Avatars live in your app data folder (`%APPDATA%\com.ezggco.eztuber\avatars\` on Windows). The
**Folder** button in the app opens the current one.

```json
{
  "format": "eztuber-avatar",
  "version": 1,
  "name": "EZ Blob",
  "defaultState": "s_happy",
  "afkState": null,
  "afkSeconds": 60,
  "states": [
    {
      "id": "s_happy",
      "name": "Happy",
      "animation": "bounce",
      "hotkey": "CommandOrControl+Alt+1",
      "midi": "note:60",
      "gamepad": "South",
      "mouse": "Mouse4",
      "chatCommand": "!happy",
      "returnAfter": 0,
      "effects": { "float": true, "dimQuiet": false, "flip": false },
      "images": {
        "idle": "happy-idle.svg",
        "talk": "happy-talk.svg",
        "idleBlink": "happy-idle-blink.svg",
        "talkBlink": "happy-talk-blink.svg"
      }
    }
  ]
}
```

- **images**: plain file names in the same folder. PNG, APNG, GIF, WebP, JPG and SVG all work, and
  animated GIF/APNG/WebP play. Any image can be `null`. Missing blink images mean no blinking, and a
  missing talking image falls back to idle.
- **animation**: `bounce` (hop when you start talking), `squash` (squash and stretch when you start talking), `shake`, `wobble` or `pulse` (while talking), or `none`.
- **hotkey**: a global shortcut such as `CommandOrControl+Alt+1`, `Shift+F13` or `Numpad5`. Leave
  it empty for none.
- **midi**: `note:<0-127>` (any key press) or `cc:<0-127>` (a knob or button going past halfway). Use the **Learn** button.
- **gamepad**: a button name such as `South` (A on Xbox), `East`, `North`, `West`, `LeftTrigger`, `RightTrigger2`, `DPadUp`, `Start` or `Select`. Use **Learn**.
- **mouse**: `Middle`, `Mouse4` or `Mouse5` (Windows). The mouse listener only runs when a state uses one.
- **effects.float**: a gentle idle sway. **effects.dimQuiet**: darkens the avatar while you're not talking. **effects.flip**: mirrors it.
- **chatCommand**: Twitch chat command that switches to this state (e.g. `!tilted`). It needs Twitch chat commands turned on in Settings.
- **returnAfter**: seconds until it switches back to the previous state (`0` = stay). Good for reactions like "Hype for 5 seconds".
- **afkState / afkSeconds** (avatar level): after this many seconds of silence, switch to `afkState` (e.g. a sleeping face). Talking switches back.
- **id**: letters, numbers, `_` and `-`. The app makes these up for you.

The app fixes anything invalid when it loads, so hand-editing is safe.

## Importing from PNGTuber Plus

Click **Import** and pick a PNGTuber Plus `.save` file. Each distinct costume becomes a state, and
its layered sprites are flattened into idle, talking, idle+blink and talking+blink images. Sprite
physics (drag, wobble, squash) can't be flattened, so a costume with wobbling sprites gets the
**float** effect instead. Animated sprite sheets use their first frame.
