import { createTheme } from '@mui/material/styles';

// The look of the site, all in one place.
//   limestone  — the page, like pale headstone stone
//   slate      — text
//   bronze     — the dash, and anything important
//   lichen     — a quiet second color
export const colors = {
  limestone: '#ECEEEA',
  surface: '#F7F8F5',
  slate: '#22303A',
  slateSoft: '#4F5D66',
  bronze: '#7A5C32',
  bronzeLight: '#A88857',
  lichen: '#56704F',
  mist: '#D3D9D1',
};

// Cinzel is modeled on Roman carved inscriptions: used only for names and dates.
export const inscription = '"Cinzel", "Times New Roman", serif';
const text = '"Source Serif 4", Georgia, serif';

export const theme = createTheme({
  palette: {
    mode: 'light',
    background: { default: colors.limestone, paper: colors.surface },
    text: { primary: colors.slate, secondary: colors.slateSoft },
    primary: { main: colors.bronze, contrastText: '#FFFFFF' },
    secondary: { main: colors.lichen },
    divider: colors.mist,
  },
  shape: { borderRadius: 6 },
  typography: {
    fontFamily: text,
    fontSize: 15,
    // Scale based on a 1.25 ratio, from an 18px reading size.
    body1: { fontSize: '1.125rem', lineHeight: 1.7 },
    body2: { fontSize: '1rem', lineHeight: 1.6 },
    h1: { fontFamily: inscription, fontWeight: 500, fontSize: 'clamp(2rem, 7vw, 3.4rem)', lineHeight: 1.15, letterSpacing: '0.04em' },
    h2: { fontFamily: text, fontWeight: 600, fontSize: '1.75rem', lineHeight: 1.3 },
    h3: { fontFamily: text, fontWeight: 600, fontSize: '1.35rem', lineHeight: 1.35 },
    subtitle1: { fontSize: '1.3rem', lineHeight: 1.6, fontStyle: 'italic' },
    button: { textTransform: 'none', fontWeight: 600, fontSize: '1rem' },
  },
  components: {
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: { root: { paddingInline: '1.25rem', minHeight: 44 } },
    },
    MuiLink: {
      defaultProps: { underline: 'hover' },
      styleOverrides: { root: { fontWeight: 600 } },
    },
    MuiTextField: { defaultProps: { fullWidth: true } },
    MuiCssBaseline: {
      styleOverrides: {
        // Clear focus ring for keyboard users
        ':focus-visible': { outline: `3px solid ${colors.bronzeLight}`, outlineOffset: 2 },
        '@media (prefers-reduced-motion: reduce)': {
          '*': { animation: 'none !important', transition: 'none !important' },
        },
      },
    },
  },
});