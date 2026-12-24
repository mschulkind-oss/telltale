import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createTransportState,
  handleTransportKey,
  seekBy,
  seekTo,
  shouldDeferLiveSync,
  sortListeningInbox,
  switchClip,
  toggleLoop,
  togglePlay,
  type AudioClip,
} from './audioTransport.ts';

const sampleClips: AudioClip[] = [
  {
    id: 'before',
    label: 'Before',
    src: '/audio/before.wav',
    gainMode: 'matched-body',
    peakDbfs: -3.0,
  },
  {
    id: 'after',
    label: 'After',
    src: '/audio/after.wav',
    gainMode: 'matched-body',
    peakDbfs: -3.0,
  },
  {
    id: 'raw',
    label: 'After (raw)',
    src: '/audio/after-raw.wav',
    gainMode: 'raw-dynamics',
    gainNote: 'Unnormalized dynamics',
  },
];

test('createTransportState validates clips and starts paused on first clip', () => {
  const state = createTransportState(sampleClips, 12.5);
  assert.equal(state.activeClipId, 'before');
  assert.equal(state.playing, false);
  assert.equal(state.currentTime, 0);
  assert.equal(state.duration, 12.5);
  assert.equal(state.loop, false);

  assert.throws(() => createTransportState([]), /at least one clip/);
  assert.throws(
    () =>
      createTransportState([
        sampleClips[0],
        { ...sampleClips[1], id: 'before' },
      ]),
    /Duplicate audio clip id/
  );
  assert.throws(
    () =>
      createTransportState([
        { ...sampleClips[0], gainMode: 'loudness-magic' as AudioClip['gainMode'] },
      ]),
    /Invalid gainMode/
  );
});

test('switchClip preserves exact playhead position and playing state', () => {
  let state = createTransportState(sampleClips, 20);
  state = togglePlay(state);
  state = seekTo(state, 7.25);

  const switched = switchClip(state, 'after');
  assert.equal(switched.activeClipId, 'after');
  assert.equal(switched.currentTime, 7.25);
  assert.equal(switched.playing, true);

  const unknown = switchClip(switched, 'missing');
  assert.equal(unknown, switched);
});

test('seekTo and seekBy clamp to [0, duration] and >= 0 when duration unknown', () => {
  const known = createTransportState(sampleClips, 10);
  assert.equal(seekTo(known, -3).currentTime, 0);
  assert.equal(seekTo(known, 4.5).currentTime, 4.5);
  assert.equal(seekTo(known, 15).currentTime, 10);
  assert.equal(seekBy(seekTo(known, 2), -5).currentTime, 0);
  assert.equal(seekBy(seekTo(known, 8), 5).currentTime, 10);

  const unknownDuration = createTransportState(sampleClips, 0);
  assert.equal(seekTo(unknownDuration, -1).currentTime, 0);
  assert.equal(seekTo(unknownDuration, 42).currentTime, 42);
});

test('handleTransportKey supports Space, 1-9, arrows, L, and ignores editable targets', () => {
  const initial = createTransportState(sampleClips, 15);

  const space = handleTransportKey(initial, ' ');
  assert.equal(space.handled, true);
  assert.equal(space.state.playing, true);

  const right = handleTransportKey(space.state, 'ArrowRight');
  assert.equal(right.handled, true);
  assert.equal(right.state.currentTime, 5);

  const clip2 = handleTransportKey(right.state, '2');
  assert.equal(clip2.handled, true);
  assert.equal(clip2.state.activeClipId, 'after');
  assert.equal(clip2.state.currentTime, 5);
  assert.equal(clip2.state.playing, true);

  const clip9 = handleTransportKey(clip2.state, '9');
  assert.equal(clip9.handled, false);
  assert.equal(clip9.state.activeClipId, 'after');

  const left = handleTransportKey(clip2.state, 'ArrowLeft');
  assert.equal(left.handled, true);
  assert.equal(left.state.currentTime, 0);

  const loop = handleTransportKey(left.state, 'L');
  assert.equal(loop.handled, true);
  assert.equal(loop.state.loop, true);
  assert.equal(toggleLoop(loop.state).loop, false);

  const inInput = handleTransportKey(initial, ' ', { inEditableTarget: true });
  assert.equal(inInput.handled, false);
  assert.equal(inInput.state.playing, false);
});

test('shouldDeferLiveSync is true only while playing', () => {
  const paused = createTransportState(sampleClips, 10);
  assert.equal(shouldDeferLiveSync(paused), false);
  assert.equal(shouldDeferLiveSync(togglePlay(paused)), true);
});

test('sortListeningInbox filters closed items and orders open statuses stably', () => {
  const sorted = sortListeningInbox([
    { id: 'w1', title: 'Working 1', status: 'working' },
    { id: 'ans', title: 'Answered', status: 'answered' },
    { id: 'af1', title: 'Awaiting 1', status: 'awaiting-feedback' },
    { id: 'r1', title: 'Ready 1', status: 'ready-for-owner' },
    { id: 'arch', title: 'Archived', status: 'archived' },
    { id: 'r2', title: 'Ready 2', status: 'ready-for-owner' },
  ]);

  assert.deepEqual(
    sorted.map((x) => x.id),
    ['r1', 'r2', 'af1', 'w1']
  );
});
