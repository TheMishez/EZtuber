# EZ Tuber WebSocket API

Connect to `ws://127.0.0.1:7856/ws` (the port is shown in the app under **OBS / Stream Deck**).
The server only listens on your own PC. Browser pages from other websites are refused; local pages
and non-browser clients (Stream Deck plugins, Touch Portal, scripts, bots) are allowed.

Every message is one JSON object.

## Events (server → you)

| event | fields | when |
|---|---|---|
| `snapshot` | `avatar`, `stateId`, `talking`, `muted` | right after connecting, and when the avatar is edited or switched |
| `state` | `stateId` | the expression changed |
| `talking` | `talking` | mouth opened or closed |
| `muted` | `muted` | mic mute toggled |
| `input` | `source` (`"gamepad"` or `"mouse"`), `key` | a gamepad or mouse button was pressed (mouse only while the mouse listener runs) |
| `twitch` | `status` (`off`/`connecting`/`connected`/`reconnecting`/`error`), `detail` | Twitch chat reader status changed |
| `chat` | `user`, `command` | a viewer's chat command switched the state |
| `ok` | `cmd` | your command worked |
| `error` | `cmd`, `error` | your command failed |

`avatar.states[].effects` has `float` and `dimQuiet`. `avatar.states[].images` has URLs (relative to `http://127.0.0.1:<port>`) for `idle`, `talk`,
`idleBlink`, `talkBlink` (any can be `null`).

## Commands (you → server)

```json
{"cmd": "getState"}
{"cmd": "listStates"}
{"cmd": "setState", "name": "Tilted"}      // or {"cmd":"setState","id":"s_tilted"}; names are case-insensitive
{"cmd": "nextState"}
{"cmd": "prevState"}
{"cmd": "talk", "on": true}                 // force mouth open (push-to-talk); false forces closed; null = follow mic
{"cmd": "mute", "on": true}
{"cmd": "toggleMute"}
```

## Stream Deck

Use any "WebSocket" Stream Deck plugin. Point it at the URL above and set the message to, for example,
`{"cmd":"setState","name":"Hype"}`. For push-to-talk, send `{"cmd":"talk","on":true}` on key down and
`{"cmd":"talk","on":null}` on key up.

## Example (Node 22+, no packages)

```js
const ws = new WebSocket('ws://127.0.0.1:7856/ws');
ws.onmessage = (e) => console.log(JSON.parse(e.data));
ws.onopen = () => ws.send(JSON.stringify({ cmd: 'nextState' }));
```
