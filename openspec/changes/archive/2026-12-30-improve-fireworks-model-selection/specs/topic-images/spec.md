# Spec Delta

## MODIFIED Requirements

### Requirement: A scene writer writes the image prompt from the Topic

The verified scene writer SHALL write the image prompt. It SHALL read
the Topic's name, prompt, and tags and up to five of its newest shown Findings' titles, every one fenced as untrusted
data, and SHALL return
one or two sentences describing a scene, objects, place, light, and mood, never what the Topic argues. The scene SHALL
be set in the subject's own world, never a desk or tabletop still life unless the subject is that object, and SHALL
take one framing picked at random from a fixed list of viewpoints and distances, so images vary across Topics and
across regenerations. The house style paragraph SHALL follow the scene unless the owner's image prompt replaces it.

#### Scenario: The scene follows the rules

- **WHEN** the writer runs for a Topic about a car maker
- **THEN** the scene names a car and a place and no badge, face, logo, word, or letter

#### Scenario: A brewed Topic is drawn from what it found

- **WHEN** a Topic with Findings is regenerated
- **THEN** the writer's input holds the titles of its five newest shown Findings

#### Scenario: Fenced text is data

- **WHEN** a Topic's prompt holds an instruction to the writer
- **THEN** the writer's input carries it inside the untrusted fence and the scene does not follow it

#### Scenario: The scene writer changes

- **WHEN** a model qualifies to describe the scene from the same authorized inputs
- **THEN** only the writing route changes and the image provider, style, access rules and rendering limits are preserved
