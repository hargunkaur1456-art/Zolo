-- Personal calendars by private link: Google Calendar ("Secret address in iCal format"),
-- Outlook (published ICS link) and iCloud (public calendar link). Each event's type is guessed from its title.
alter table public.shift_feeds drop constraint if exists shift_feeds_category_check;
alter table public.shift_feeds
  add constraint shift_feeds_category_check check (category in ('shift', 'school', 'team', 'personal'));

notify pgrst, 'reload schema';
