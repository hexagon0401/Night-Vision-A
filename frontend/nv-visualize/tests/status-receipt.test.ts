// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import {statusRunReceipt} from '../src/monitor/status-receipt';
import {renderRunReceipt} from '../src/monitor/run-receipt-view';
const now=Date.parse('2026-12-11T12:00:00Z');
const start='2026-12-11T11:21:10.123456+00:00';
const previous={state:'complete',started:'2026-12-11T02:00:00Z'};
const payload=(run:unknown)=>({
 runs:[run,previous],providers:[{created:'2026-12-11T11:20:00Z',metadata:{acquired_at:'2026-12-11T11:20:00Z'}}],
 last_success:'2026-12-11T11:20:00Z',stale:false,
});
describe('legacy monitor receipt adapter',()=>{
 it('selects newest explicit execution without claiming same-run publication or source freshness',()=>{
  const fields=statusRunReceipt(payload({state:'complete',started:start,completed:'2026-12-11T11:34:00Z'}),now);
  expect(fields).toEqual({runStatus:'success',publicationStatus:'unknown',sourceFreshness:'unknown',sourceAt:null,runAt:Date.parse('2026-12-11T11:21:10.123Z'),publishedAt:null});
 });
 it('separates last failed execution from historical snapshots',()=>{
  const fields=statusRunReceipt(payload({state:'failed',started:start}),now);
  const list=renderRunReceipt(fields);
  expect(Array.from(list.querySelectorAll('dd'),node=>node.textContent)).toEqual(['실패','미확인','미확인','미확인','2026-12-11T11:21:10.123Z','미확인']);
 });
 it.each(['running','skipped','unexpected'])('does not guess an outcome for %s',state=>{
  expect(statusRunReceipt(payload({state,started:start}),now).runStatus).toBe('unknown');
 });
 it.each([null,{}, {runs:{}}, {runs:[null,previous]}, {runs:[]}])('safely rejects absent or malformed latest run %j',value=>{
  expect(statusRunReceipt(value,now)).toMatchObject({runStatus:'unknown',runAt:null,publicationStatus:'unknown'});
 });
 it.each(['2026-12-11','2026-12-11T11:21:10','2026-02-30T11:21:10Z','2026-12-11T13:20:00Z','2026-12-11T11:21:10-00:00'])('does not treat %s as verified run time',started=>{
  expect(statusRunReceipt(payload({state:'complete',started}),now)).toMatchObject({runStatus:'success',runAt:null,publicationStatus:'unknown'});
 });
});
