import { useCallback, useEffect, useRef, useState } from 'react';
import type { TabsActions } from '@mui/material';
import { Link as RouterLink, useParams, useSearchParams } from 'react-router';
import { Alert, Badge, Box, Button, Chip, Skeleton, Tab, Tabs, Typography } from '@mui/material';
import ArrowBack from '@mui/icons-material/ArrowBack';
import Visibility from '@mui/icons-material/Visibility';
import { ApiError, family, type ManageData } from '../../api';
import { FamilyLayout } from '../../components/FamilyLayout';
import { yearOf } from '../../dates';
import { colors, inscription } from '../../theme';
import { statusLabel } from './Dashboard';
import { DetailsTab } from './manage/DetailsTab';
import { FamilyTab } from './manage/FamilyTab';
import { HistoryTab } from './manage/HistoryTab';
import { MemoriesTab } from './manage/MemoriesTab';
import { PhotosTab } from './manage/PhotosTab';
import { PublishTab } from './manage/PublishTab';
import { StoryTab } from './manage/StoryTab';

export interface TabProps {
  data: ManageData;
  reload: () => Promise<void>;
}

const TABS = [
  { key: 'details', label: 'Details' },
  { key: 'story', label: 'Story and timeline' },
  { key: 'photos', label: 'Photos' },
  { key: 'memories', label: 'Memories' },
  { key: 'family', label: 'Family' },
  { key: 'publish', label: 'Publish and QR code' },
  { key: 'history', label: 'History' },
] as const;

// /family/m/:id — edit one memorial. Each section is a tab (?tab=story).
export function Manage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.key === params.get('tab'))?.key ?? 'details';
  const [data, setData] = useState<ManageData | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await family.manage(id));
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, 'Could not load this memorial'));
    }
  }, [id]);

  useEffect(() => {
    reload();
  }, [reload]);

  useEffect(() => {
    if (data) document.title = `Editing ${data.memorial.firstName} ${data.memorial.lastName}`;
  }, [data]);

  // The underline under the open tab is measured from the tab widths. Re-measure
  // once the fonts have loaded and whenever a count badge appears or changes.
  // On a phone, also slide the tab row so the open tab is in view (for example
  // when a notification opens the History tab, the last one).
  const tabsRef = useRef<TabsActions>(null);
  useEffect(() => {
    const settle = () => {
      tabsRef.current?.updateIndicator();
      tabsRef.current?.updateScrollButtons();
      document
        .querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };
    settle();
    document.fonts?.ready.then(settle);
  }, [tab, data?.pendingTributeCount, data?.pendingJoinRequestCount, Boolean(data)]);

  if (error) {
    return (
      <FamilyLayout>
        <Alert severity="error">{error.status === 404 ? "This memorial doesn't exist, or you're not part of it." : error.message}</Alert>
        <Button component={RouterLink} to="/family" startIcon={<ArrowBack />} sx={{ mt: 3 }}>Your memorials</Button>
      </FamilyLayout>
    );
  }
  if (!data) {
    return (
      <FamilyLayout>
        <Skeleton height={60} width="60%" />
        <Skeleton variant="rounded" height={320} sx={{ mt: 3 }} />
      </FamilyLayout>
    );
  }

  const m = data.memorial;
  const years = [yearOf(m.birthDate), yearOf(m.deathDate)].filter(Boolean).join(' – ');
  const props: TabProps = { data, reload };

  return (
    <FamilyLayout>
      <Button component={RouterLink} to="/family" startIcon={<ArrowBack />} size="small" color="inherit" sx={{ mb: 2, ml: -1 }}>
        Your memorials
      </Button>

      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'flex-end', justifyContent: 'space-between' }}>
        <Box>
          <Typography component="h1" sx={{ fontFamily: inscription, fontSize: { xs: '1.8rem', sm: '2.2rem' }, lineHeight: 1.2 }}>
            {m.firstName} {m.lastName}
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 1, flexWrap: 'wrap' }}>
            {years && <Typography sx={{ color: colors.bronze, fontFamily: inscription }}>{years}</Typography>}
            <Chip size="small" variant="outlined" label={statusLabel(m)} color={m.status === 'published' ? 'secondary' : 'default'} />
            <Chip size="small" variant="outlined" label={data.myRole === 'owner' ? 'You are an owner' : 'You are an editor'} />
          </Box>
        </Box>
        <Button component={RouterLink} to={`/family/m/${m.id}/preview`} variant="outlined" startIcon={<Visibility />}>
          Preview
        </Button>
      </Box>

      {m.hiddenAt && (
        <Alert severity="error" sx={{ mt: 3 }}>
          Site support has hidden this memorial from visitors while they look into a concern
          {m.hiddenReason ? `: ${m.hiddenReason}` : '.'} You can keep editing. It comes back once the review is finished.
        </Alert>
      )}

      {data.pendingApprovals.length > 0 && data.myRole === 'owner' && (
        <Alert severity="warning" sx={{ mt: 3 }} action={<Button color="inherit" onClick={() => setParams({ tab: 'family' })}>Review</Button>}>
          A request is waiting for an owner's decision.
        </Alert>
      )}

      <Box sx={{ borderBottom: `1px solid ${colors.mist}`, mt: 3 }}>
        <Tabs
          action={tabsRef}
          value={tab}
          onChange={(_, v) => setParams({ tab: v }, { replace: true })}
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
        >
          {TABS.map((t) => (
            <Tab
              key={t.key}
              value={t.key}
              sx={{ textTransform: 'none', fontSize: '1rem', minHeight: 52 }}
              label={
                (t.key === 'memories' && data.pendingTributeCount > 0) || (t.key === 'family' && data.pendingJoinRequestCount > 0) ? (
                  <Badge
                    color="primary"
                    badgeContent={t.key === 'memories' ? data.pendingTributeCount : data.pendingJoinRequestCount}
                    sx={{ mr: 1.5, '& .MuiBadge-badge': { right: -14 } }}
                  >
                    {t.label}
                  </Badge>
                ) : (
                  t.label
                )
              }
            />
          ))}
        </Tabs>
      </Box>

      <Box sx={{ pt: 4 }}>
        {tab === 'details' && <DetailsTab {...props} />}
        {tab === 'story' && <StoryTab {...props} />}
        {tab === 'photos' && <PhotosTab {...props} />}
        {tab === 'memories' && <MemoriesTab {...props} />}
        {tab === 'family' && <FamilyTab {...props} />}
        {tab === 'publish' && <PublishTab {...props} />}
        {tab === 'history' && <HistoryTab {...props} />}
      </Box>
    </FamilyLayout>
  );
}