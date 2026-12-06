import assert from 'node:assert/strict';
import {test} from 'node:test';

test('calendar grid preserves leap days and local date strings',async()=>{
 const {calendarWeeks}=await import('../lib/flights/calendar.ts');
 const weeks=calendarWeeks('2032-02-15');
 assert.deepEqual(weeks[0],['2032-02-01','2032-02-02','2032-02-03','2032-02-04','2032-02-05','2032-02-06','2032-02-07']);
 assert.deepEqual(calendarWeeks('2032-03-01')[0],[null,'2032-03-01','2032-03-02','2032-03-03','2032-03-04','2032-03-05','2032-03-06']);
 assert.equal(weeks.flat().filter(Boolean).length,29);
 assert.ok(weeks.flat().includes('2032-02-29'));
});

test('arrow, week and month navigation keep exact calendar dates',async()=>{
 const {calendarKeyDate,shiftCalendarMonth}=await import('../lib/flights/calendar.ts');
 assert.equal(calendarKeyDate('2030-03-10','ArrowRight',false),'2030-03-11');
 assert.equal(calendarKeyDate('2030-03-10','ArrowUp',false),'2030-03-03');
 assert.equal(calendarKeyDate('2030-03-10','End',false),'2030-03-16');
 assert.equal(calendarKeyDate('2032-02-29','PageDown',true),'2033-02-28');
 assert.equal(calendarKeyDate('2030-12-31','ArrowRight',false),'2031-01-01');
 assert.equal(shiftCalendarMonth('2030-01-31',1),'2030-02-28');
 assert.equal(shiftCalendarMonth('0001-01-01',-1),'0001-01-01');
});
