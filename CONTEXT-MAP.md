# Context map

Follow the relevant section in [the glossary](CONTEXT.md). For file ownership
and dependency rules see [architecture](docs/agents/architecture.md).

| Area | Input and output | Decisions |
| --- | --- | --- |
| [Discovery](CONTEXT.md#discovery) | One validated Gallery list produces deduplicated ImageAssets and excluded site assets. | 0004, 0018 |
| [Download](CONTEXT.md#download) | Each asset produces one ordered outcome. Storage publishes the image and its digest. | 0026 |
| [Gallery tracking](CONTEXT.md#gallery-tracking) | List, disk sightings and prior state produce a new state and archive counts. | 0027 |
| [Diagnostics](CONTEXT.md#diagnostics) | A Run report, state and file probe determine the verdict. Deep checks also inspect the archive independently. | 0002, 0007, 0009 |
| [Data](CONTEXT.md#data) | The resolved data directory scopes configuration, storage and the Run claim. | 0019, 0025 |

Look up numbers in the [ADR index](docs/adr/README.md). Shared names are
defined [once](CONTEXT.md#shared). The list feeds both Discovery and Gallery
tracking. A missing list leaves Gallery comparison unavailable.
