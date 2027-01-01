"""The voice of a film, and the second every word of it is said.

say.py <job.json>. One clip a scene, kept and used again while its words are the same; then the
clips laid out in time as voice.wav, with words.js, captions.vtt and voice.json beside it.
"""
import difflib
import json
import os
import re
import subprocess
import sys

RATE = 24000
# The quiet after a sentence or a clause, in seconds, and the loudness of the whole.
REST = 0.5
LOUD = -16
STOPS = re.compile(r'[.:!?]["\')\u201d\u2019]?$')
MARKS = '.,!?;:\u2014\u2026"()\u201c\u201d '


def words_of(text):
    """The words as they are written; a mark standing alone goes with the word before it."""
    out = []
    for word in text.split():
        if out and not re.search(r'\w', word):
            out[-1] += ' ' + word
        else:
            out.append(word)
    return out


def spoken_as(text, said):
    for written, spoken in said:
        text = text.replace(written, spoken)
    return text


def timed(words, sounds, phonemes):
    """Each word with when it starts and ends.

    `sounds` is what each word is by itself, `phonemes` what was spoken, as (sound, start, end).
    Two words run together ("at once") are one group there, so where the groups do not number the
    same the two are matched sound by sound.
    """
    groups = [[]]
    for sound, start, end in phonemes:
        if sound == ' ':
            groups.append([])
        elif sound not in MARKS:
            groups[-1].append((sound, start, end))
    groups = [group for group in groups if group]
    counts = [len(one.split()) for one in sounds]
    spans = [None] * len(words)
    if sum(counts) == len(groups):
        at = 0
        for n, count in enumerate(counts):
            mine = [one for group in groups[at:at + count] for one in group]
            at += count
            if mine:
                spans[n] = [mine[0][1], mine[-1][2]]
    else:
        heard = [one for group in groups for one in group]
        want = [(c, n) for n, one in enumerate(sounds) for c in one if c not in MARKS]
        match = difflib.SequenceMatcher(
            None, [c for c, _ in want], [sound for sound, _, _ in heard], autojunk=False
        )
        for a, b, size in match.get_matching_blocks():
            for k in range(size):
                n = want[a + k][1]
                _, start, end = heard[b + k]
                spans[n] = [start, end] if spans[n] is None else [spans[n][0], end]
    # One that was not heard by itself has the room between its neighbours.
    long = phonemes[-1][2] if phonemes else 0.0
    for n, span in enumerate(spans):
        if span is None:
            before = spans[n - 1][1] if n else 0.0
            after = next((one[0] for one in spans[n + 1:] if one), long)
            spans[n] = [before, max(before, after)]
    return [[word, span[0], span[1]] for word, span in zip(words, spans)]


def phrases_of(words):
    """Caption lines of one scene: about 42 letters, ended at a mark, never one short word alone."""
    lines, line = [], []
    for word in words:
        line.append(word)
        said = ' '.join(one[0] for one in line)
        if STOPS.search(word[0]) or (word[0].endswith(',') and len(line) >= 4) or len(said) > 40:
            lines.append(line)
            line = []
    if line:
        lines.append(line)
    n = 1
    while n < len(lines):
        both = ' '.join(one[0] for one in lines[n - 1] + lines[n])
        if len(lines[n]) <= 2 and len(both) < 62 and not STOPS.search(lines[n - 1][-1][0]):
            lines[n - 1] += lines.pop(n)
        else:
            n += 1
    return lines


def stamp(seconds):
    ms = round(seconds * 1000)
    return f'{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d}.{ms % 1000:03d}'


def captions(phrases, long, drawn):
    """WebVTT. A film with its words in the picture says so, and a player leaves these off."""
    out = ['WEBVTT', '']
    if drawn:
        out += ['NOTE in the picture', '']
    for n, (_, words) in enumerate(phrases):
        end = words[-1][2] + 0.6
        end = min(end, phrases[n + 1][1][0][1] - 0.02 if n + 1 < len(phrases) else long)
        out += [f'{stamp(words[0][1])} --> {stamp(end)}', ' '.join(one[0] for one in words), '']
    return '\n'.join(out)


def main():
    import numpy as np
    import soundfile as sf
    from kokoro_onnx import Kokoro

    with open(sys.argv[1], encoding='utf8') as file:
        job = json.load(file)
    film, folder, tools = job['film'], job['folder'], job['tools']
    clips = os.path.join(folder, 'voice')
    os.makedirs(clips, exist_ok=True)
    lang = 'en-gb' if film['voice'].startswith('b') else 'en-us'
    voice = None
    scenes = []
    for n, scene in enumerate(film['scenes']):
        print(f"Speaking scene {n + 1} of {len(film['scenes'])}", flush=True)
        words = words_of(scene['say'])
        spoken = spoken_as(scene['say'], film['said'])
        key = json.dumps([film['voice'], film['speed'], spoken, words])
        wav, kept = (os.path.join(clips, scene['id'] + end) for end in ('.wav', '.json'))
        known = None
        if os.path.exists(wav) and os.path.exists(kept):
            with open(kept, encoding='utf8') as file:
                known = json.load(file)
        if known is None or known['key'] != key:
            voice = voice or Kokoro(
                os.path.join(tools, 'kokoro-timed.onnx'), os.path.join(tools, 'voices.bin')
            )
            # No pauses of its own: it cannot place one after a mark, and they are added below.
            sound, rate, times = voice.create_timed(
                spoken, film['voice'], film['speed'], lang, sentence_pause=0, clause_pause=0
            )
            if rate != RATE:
                sys.exit(f'the voice speaks at {rate} Hz, and {RATE} was expected')
            sounds = [
                voice.tokenizer.phonemize(spoken_as(one, film['said']), lang) for one in words
            ]
            spans = [(one.phoneme, float(one.start), float(one.end)) for one in times]
            known = {'key': key, 'words': timed(words, sounds, spans)}
            # The sound before what says it is there: stopped between the two, it is spoken again.
            sf.write(wav, sound, RATE)
            with open(kept, 'w', encoding='utf8') as file:
                json.dump(known, file, ensure_ascii=False)
        sound, _ = sf.read(wav)
        scenes.append((scene, sound, known['words']))

    out, said, phrases, at = [], {}, [], 0
    for scene, sound, words in scenes:
        loud = sound[np.abs(sound) > 0.01]
        # Every clip at the same level, so no scene is louder than the next.
        sound = sound * (10 ** (-20 / 20) / np.sqrt((loud**2).mean())) if len(loud) else sound
        quiet = round(scene['gap'] * RATE)
        out.append(np.zeros(quiet))
        at += quiet
        start, added, cut, mine = at, 0, 0, []
        for n, (word, begin, end) in enumerate(words):
            moved = (start + added) / RATE
            mine.append([word, round(begin + moved, 3), round(end + moved, 3)])
            if n + 1 == len(words) or not STOPS.search(word):
                continue
            # A rest goes in at the quietest point between the two words.
            after = words[n + 1][1]
            rest = max(0, int((REST - (after - end)) * RATE))
            low = max(0, int((end - 0.02) * RATE))
            high = min(len(sound), max(int(after * RATE), low + 121))
            level = [np.abs(sound[q:q + 120]).mean() for q in range(low, high, 60)]
            if not level or rest == 0:
                continue
            here = low + 60 * int(np.argmin(level)) + 60
            out += [sound[cut:here], np.zeros(rest)]
            cut, added = here, added + rest
        out.append(sound[cut:])
        at = start + len(sound) + added
        said[scene['id']] = mine
        phrases += [[scene['id'], line] for line in phrases_of(mine)]
    # As long as a whole number of frames.
    long = int(np.ceil((at / RATE + film['tail']) * 30)) / 30
    samples = round(long * RATE)
    mix = np.concatenate(out + [np.zeros(max(0, samples - at) + 1)])[:samples]

    print('Levelling the sound', flush=True)
    raw = os.path.join(clips, 'mix.wav')
    sf.write(raw, mix, RATE)
    from_raw = [job['ffmpeg'], '-hide_banner', '-nostdin', '-y', '-i', raw]
    heard = subprocess.run(
        from_raw + ['-af', 'loudnorm=print_format=json', '-f', 'null', '-'],
        capture_output=True, text=True, check=True,
    ).stderr
    level = json.loads(heard[heard.rindex('{'):heard.rindex('}') + 1])
    gain = LOUD - float(level['input_i'])
    limit = 'alimiter=limit=0.82:level=false:attack=2:release=40'
    subprocess.run(
        from_raw + ['-v', 'error', '-af', f'volume={gain}dB,aresample=48000,{limit}',
                    '-ac', '2', '-c:a', 'pcm_s16le', os.path.join(folder, 'voice.wav')],
        check=True,
    )
    os.remove(raw)

    drawn = film['captions'] == 'picture'
    page = {'WORDS': said, 'PHRASES': phrases, 'LONG': round(long, 4), 'CAPTIONS': drawn}
    with open(os.path.join(folder, 'words.js'), 'w', encoding='utf8') as file:
        for name, value in page.items():
            file.write(f'window.{name} = {json.dumps(value, ensure_ascii=False)}\n')
    with open(os.path.join(folder, 'captions.vtt'), 'w', encoding='utf8') as file:
        file.write(captions(phrases, long, drawn))
    spans = {one: [words[0][1], words[-1][2]] for one, words in said.items()}
    with open(os.path.join(folder, 'voice.json'), 'w', encoding='utf8') as file:
        made = {'key': job['voiceKey'], 'long': round(long, 4), 'scenes': spans, 'words': said}
        json.dump(made, file, ensure_ascii=False)
    for one, (begin, end) in spans.items():
        print(f'  {one}: {begin:.2f} to {end:.2f} s')
    print(f'The voice is made: {long:.1f} seconds, {len(spans)} scenes', flush=True)


if __name__ == '__main__':
    main()
