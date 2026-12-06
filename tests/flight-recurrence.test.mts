import assert from 'node:assert/strict';
import {test} from 'node:test';

test('calendar recurrence uses the selected weekday and reports missing days',async()=>{
 const {generateFlightDates}=await import('../lib/flights/recurrence.ts');
 assert.deepEqual(generateFlightDates({start:'2030-01-01',pattern:'monthly-weekday',weekday:0,ordinal:4,count:3}),{
  dates:['2030-01-27','2030-02-24','2030-03-24'],skipped:[],
 });
 assert.deepEqual(generateFlightDates({start:'2030-01-31',pattern:'monthly',end:'2030-04-30'}),{
  dates:['2030-01-31','2030-03-31'],skipped:['2030-02','2030-04'],
 });
});

test('calendar recurrence offers bounded weekly, custom and day-of-month schedules',async()=>{
 const {generateFlightDates}=await import('../lib/flights/recurrence.ts');
 for(const [pattern,second] of [['daily','2030-01-02'],['weekly','2030-01-08'],['biweekly','2030-01-15']] as const){
  assert.deepEqual(generateFlightDates({start:'2030-01-01',pattern,count:2}),{dates:['2030-01-01',second],skipped:[]});
 }
 assert.deepEqual(generateFlightDates({start:'2030-01-20',pattern:'monthly-day',day:10,count:2}),{
  dates:['2030-02-10','2030-03-10'],skipped:[],
 });
 assert.deepEqual(generateFlightDates({start:'2030-01-01',pattern:'custom',custom:['2030-03-01','2030-01-15']}),{
  dates:['2030-01-15','2030-03-01'],skipped:[],
 });
 assert.ok('error' in generateFlightDates({start:'2030-01-01',pattern:'daily',end:'2030-04-01'}));
 assert.ok('error' in generateFlightDates({start:'2030-01-01',pattern:'custom',custom:['2030-02-30']}));
});

test('recurring departures preserve local time across daylight saving and report gaps',async()=>{
 const {resolveFlightDates}=await import('../lib/flights/recurrence.ts');
 assert.deepEqual(resolveFlightDates(['2030-03-09','2030-03-10'],'10:00','America/Los_Angeles','',0),{
  departures:['2030-03-09T18:00:00.000Z','2030-03-10T17:00:00.000Z'],
 });
 assert.match(JSON.stringify(resolveFlightDates(['2030-03-09','2030-03-10'],'02:30','America/Los_Angeles','',0)),/2030-03-10 has no departure/);
 assert.match(JSON.stringify(resolveFlightDates(['2030-11-03'],'01:30','America/Los_Angeles','',0)),/has two departures/);
 assert.deepEqual(resolveFlightDates(['2030-11-03'],'01:30','America/Los_Angeles','later',0),{
  departures:['2030-11-03T09:30:00.000Z'],
 });
 assert.ok('error' in resolveFlightDates(['2030-11-03','2030-11-03'],'01:30','America/Los_Angeles','later',0));
});
