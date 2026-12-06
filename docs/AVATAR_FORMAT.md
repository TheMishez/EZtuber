# Avatar format

An avatar is just a folder: an `avatar.json` plus images. Zip the folder to share it.

Avatars live in your app data folder (`%APPDATA%\com.ezggco.eztuber\avatars\` on Windows). The
**Folder** button in the app opens the current one.

```json
{
  "format": "eztuber-avatar",
  "version": 1,
  "name": "EZ Blob",
  "defaultState": "s_happy",
  "states": [
    {
      "id": "s_happy",
      "name": "Happy",
      "animation": "bounce",
      "hotkey": "CommandOrControl+Alt+1",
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
- **animation**: `bounce` (hop when you start talking), `shake` (jitter while talking) or `none`.
- **hotkey**: a global shortcut such as `CommandOrControl+Alt+1`, `Shift+F13` or `Numpad5`. Leave
  it empty for none.
- **id**: letters, numbers, `_` and `-`. The app makes these up for you.

The app fixes anything invalid when it loads, so hand-editing is safe.
