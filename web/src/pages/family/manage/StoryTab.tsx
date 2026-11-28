import { formatDate } from '../../../dates';
import type { TabProps } from '../Manage';
import { ItemList } from './ItemList';

const PRECISION = [
  { value: 'day', label: 'Exact day' },
  { value: 'month', label: 'Month and year' },
  { value: 'year', label: 'Year only' },
  { value: 'decade', label: 'Decade only' },
];

// The life story: chapters, timeline moments, quick facts, and the people in their life.
export function StoryTab({ data, reload }: TabProps) {
  const id = data.memorial.id;
  const chapterOptions = [{ value: '', label: 'None' }, ...data.chapters.map((c) => ({ value: c.id, label: c.title }))];

  return (
    <>
      <ItemList
        memorialId={id}
        kind="chapters"
        title="Life story chapters"
        hint="Tell their story in parts: growing up, the work they loved, the family they raised."
        addLabel="Add a chapter"
        emptyText="No chapters yet. Start with where they grew up."
        items={data.chapters}
        reload={reload}
        fields={[
          { name: 'title', label: 'Chapter title', required: true, wide: true, placeholder: 'Growing up in El Paso' },
          { name: 'startYear', label: 'From year', type: 'year' },
          { name: 'endYear', label: 'To year', type: 'year' },
          { name: 'body', label: 'The story', type: 'multiline' },
        ]}
        summary={(c) => ({
          primary: c.title,
          secondary: [c.startYear && c.endYear ? `${c.startYear}–${c.endYear}` : c.startYear, c.body].filter(Boolean).join('. '),
        })}
      />

      <ItemList
        memorialId={id}
        kind="timeline"
        title="Timeline moments"
        hint="Big moments, in order by date. Not sure of the exact day? Pick any day that year and choose “Year only”."
        addLabel="Add a moment"
        emptyText="No moments yet. Graduations, weddings, first homes, retirements all belong here."
        items={data.timeline}
        reorderable={false}
        reload={reload}
        fields={[
          { name: 'title', label: 'What happened', required: true, wide: true, placeholder: 'Married Ernesto' },
          { name: 'eventDate', label: 'When', type: 'date' },
          { name: 'datePrecision', label: 'How exact is that date?', type: 'select', options: PRECISION, defaultValue: 'day' },
          { name: 'location', label: 'Where', wide: true },
          { name: 'chapterId', label: 'Part of chapter (optional)', type: 'select', options: chapterOptions, wide: true },
          { name: 'description', label: 'More about it', type: 'multiline' },
        ]}
        summary={(e) => ({
          primary: e.title,
          secondary: [formatDate(e.eventDate, e.datePrecision), e.location].filter(Boolean).join(', '),
        })}
      />

      <ItemList
        memorialId={id}
        kind="facts"
        title="Quick facts"
        hint="Short facts shown near the top of the page, like a sidebar."
        addLabel="Add a fact"
        emptyText="No quick facts yet. Try Occupation, Military service, Faith or Favorite song."
        items={data.facts}
        reload={reload}
        fields={[
          { name: 'label', label: 'Label', required: true, placeholder: 'Occupation' },
          { name: 'value', label: 'Value', required: true, placeholder: 'Nurse for 35 years' },
        ]}
        summary={(f) => ({ primary: f.label, secondary: f.value })}
      />

      <ItemList
        memorialId={id}
        kind="relationships"
        title="Family and friends"
        hint="The people in their life. You can list several people on one line, like “Daniel, Teresa and Ana, her children”."
        addLabel="Add a person"
        emptyText="No one listed yet."
        items={data.relationships}
        reload={reload}
        fields={[
          { name: 'personName', label: 'Name', required: true, wide: true },
          { name: 'relationship', label: 'Who they were to them', required: true, placeholder: 'husband of 52 years', wide: true },
          { name: 'isLiving', label: 'Has passed away', type: 'checkbox', invert: true },
        ]}
        summary={(p) => ({ primary: p.personName, secondary: p.relationship + (p.isLiving === false ? ' (passed away)' : '') })}
      />
    </>
  );
}