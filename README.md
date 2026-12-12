# Spiro-Player

Das Gerüst, um Spiro-Szenen in Webseiten abzuspielen: das Element `<spiro-scene>` mit Laden, Spinner und Fehlermeldung.
Die Szenen selbst sind nicht hier. Jede Szene wird aus Spiro als eigene WebAssembly-Datei exportiert, nur mit dem, was
sie braucht, und liegt bei der Webseite, die sie zeigt.

## Einbetten

```html
<script type="module" src="https://krizzzly.github.io/spiro-player/v1/spiro-scene.js"></script>

<spiro-scene src="szenen/meine-szene/" version="…"></spiro-scene>
```

`src` ist der Ordner einer exportierten Szene mit `scene.js` und `scene_bg.wasm`. Ohne Höhe übernimmt das Element das
Format der Szene; mit `style="width: …; height: …"` lässt es sich frei bemessen. Mehrere Szenen auf einer Seite gehen. `version` (vom Export) sorgt dafür, dass eine neue Fassung
der Szene gleich geladen wird und nicht aus dem Zwischenspeicher kommt.

Bis die Szene bereit ist, zeigt das Element einen Spinner. Hat sie Musik, erscheint unten rechts «Ton an»: Browser spielen
Ton erst nach einem Klick. Die Musik rechnet dann in einem AudioWorklet, die Bilder laufen im Takt mit.

## Beispiele

- [detroit](https://krizzzly.github.io/spiro-player/beispiele/detroit/): 3D-Wand und Objekt, mit Musik.
- [bronzeman](https://krizzzly.github.io/spiro-player/beispiele/bronzeman/): tanzender Bronzemann im Glastunnel, mit Musik.

Die Tänze des Bronzemanns stammen aus «Human Dance Animations FREE» von Kevin Iglesias (Unity Asset Store), fest in
die Szene übersetzt.

## Voraussetzungen

- WebGPU: aktuelles Chrome oder Edge, Safari ab 26, Firefox ab 141 (Windows). Sonst zeigt das Element einen Hinweis.
- Die Seite muss über https laufen (WebGPU gibt es nur in einem sicheren Kontext).

## Versionen

Jede Version hat ihren eigenen Ordner (`v1/`, später `v2/` …) und ändert sich danach nicht mehr. Eingebettete Seiten
bleiben so lauffähig.

## Lizenz

MIT oder Apache-2.0, nach Wahl.
