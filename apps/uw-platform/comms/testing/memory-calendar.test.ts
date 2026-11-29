import { calendarWorld, describeCalendarContract } from './calendar-contract.ts';
import { memoryCalendar } from './memory-calendar.ts';

describeCalendarContract('the memory adapter', async () => memoryCalendar(calendarWorld));
