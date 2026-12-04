import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge, Box, Button, IconButton, Popover, Tooltip, Typography } from '@mui/material';
import NotificationsNone from '@mui/icons-material/NotificationsNone';
import { family, type AppNotification } from '../api';
import { timeAgo } from '../dates';
import { colors } from '../theme';

// The bell in the family header: tells you when the other owner asks for
// something, when something is removed or restored, when someone joins, and
// when a memory is waiting. Checks for news every minute.
export function NotificationBell() {
  const navigate = useNavigate();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unread, setUnread] = useState(0);

  const load = useCallback(async () => {
    try {
      const r = await family.notifications();
      setItems(r.notifications);
      setUnread(r.unread);
    } catch {
      /* signed out or offline: try again next time */
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 60_000);
    const onFocus = () => load();
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [load]);

  function open(e: React.MouseEvent<HTMLElement>) {
    setAnchor(e.currentTarget);
    load();
  }

  async function close() {
    setAnchor(null);
    // Opening the list counts as reading it.
    if (unread > 0) {
      setUnread(0);
      setItems((all) => all.map((n) => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })));
      await family.markRead().catch(() => {});
    }
  }

  function go(n: AppNotification) {
    close();
    if (n.link) navigate(n.link);
  }

  return (
    <>
      <Tooltip title="Notifications">
        <IconButton onClick={open} aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'} color="inherit">
          <Badge badgeContent={unread} color="primary" max={99}>
            <NotificationsNone />
          </Badge>
        </IconButton>
      </Tooltip>
      <Popover
        open={Boolean(anchor)}
        anchorEl={anchor}
        onClose={close}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ paper: { sx: { width: 'min(380px, calc(100vw - 24px))', maxHeight: '70vh', mt: 1 } } }}
      >
        <Typography sx={{ fontWeight: 600, px: 2, pt: 2, pb: 1 }}>Notifications</Typography>
        {items.length === 0 ? (
          <Typography variant="body2" sx={{ color: 'text.secondary', px: 2, pb: 3 }}>
            Nothing yet. You'll hear here when someone in the family changes something important.
          </Typography>
        ) : (
          <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
            {items.map((n) => (
              <Box component="li" key={n.id} sx={{ borderTop: `1px solid ${colors.mist}` }}>
                <Button
                  onClick={() => go(n)}
                  sx={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    px: 2,
                    py: 1.5,
                    fontWeight: 400,
                    color: 'text.primary',
                    borderRadius: 0,
                    bgcolor: n.readAt ? 'transparent' : 'rgba(122, 92, 50, 0.07)',
                  }}
                >
                  <Typography variant="body2" sx={{ fontWeight: n.readAt ? 400 : 600 }}>{n.message}</Typography>
                  <Typography variant="body2" sx={{ color: 'text.secondary', fontSize: '.85rem', mt: 0.25 }}>
                    {[n.memorialName, timeAgo(n.createdAt)].filter(Boolean).join(', ')}
                  </Typography>
                </Button>
              </Box>
            ))}
          </Box>
        )}
      </Popover>
    </>
  );
}