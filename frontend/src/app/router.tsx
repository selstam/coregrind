import {
  createBrowserRouter,
  Navigate,
  Outlet,
  redirect,
  type RouteObject,
} from 'react-router-dom'
import { AppLayout } from '../layouts/AppLayout'
import { DashboardPage } from '../pages/DashboardPage'
import { DevicesPage } from '../pages/DevicesPage'
import { SettingsPage } from '../pages/SettingsPage'
import { AdminPage } from '../pages/AdminPage'
import { AccountPage } from '../pages/AccountPage'
import { PasswordRecoveryPage } from '../pages/PasswordRecoveryPage'
import { EmailConfirmationPage } from '../pages/EmailConfirmationPage'
import { InstanceSetupGate, InstanceSetupPage } from '../pages/InstanceSetupPage'
import { RequireSession } from '../features/account/SessionProvider'
import {
  ProfileProvider,
  RequireOnboarding,
} from '../features/profile/ProfileProvider'
import { NotFoundPage, RouteErrorPage } from '../pages/NotFoundPage'
import { OnboardingPage } from '../pages/OnboardingPage'
import { WorkoutLayout } from '../features/workouts/StudioShared'
import { WorkoutBrowse } from '../features/workouts/WorkoutBrowse'
import { CommunityDetail } from '../features/workouts/CommunityDetail'
import { LibraryList, WorkoutDetail } from '../features/workouts/LibraryPages'
import { WorkoutEditorPage } from '../features/workouts/WorkoutEditorPage'
import { ImportPage } from '../features/workouts/ImportPage'
import { TrainingShell, TrainingPage } from '../features/training/TrainingPages'
import { RecoveryPage } from '../features/training/RecoveryPage'
import {
  ActivitiesPage,
  ActivityPage,
} from '../features/training/ActivityPages'

const routes: RouteObject[] = [
  { path: '/login', element: <InstanceSetupGate><AccountPage key="login" action="login" /></InstanceSetupGate> },
  { path: '/setup', element: <InstanceSetupPage /> },
  { path: '/forgot-password', element: <PasswordRecoveryPage /> },
  { path: '/reset-password', element: <PasswordRecoveryPage reset /> },
  { path: '/confirm-email', element: <EmailConfirmationPage /> },
  { path: '/resend-confirmation', element: <EmailConfirmationPage resend /> },
  {
    path: '/register',
    element: <InstanceSetupGate><AccountPage key="register" action="register" /></InstanceSetupGate>,
  },
  {
    element: (
      <RequireSession>
        <ProfileProvider>
          <RequireOnboarding>
            <AppLayout />
          </RequireOnboarding>
        </ProfileProvider>
      </RequireSession>
    ),
    children: [
      { path: '/', element: <DashboardPage /> },
      { path: '/onboarding', element: <OnboardingPage /> },
      { path: '/recovery', element: <RecoveryPage /> },
      {
        path: '/calendar',
        lazy: async () => ({
          Component: (await import('../features/calendar/CalendarPage')).CalendarPage,
        }),
      },
      {
        path: '/plans',
        lazy: async () => ({
          Component: (await import('../features/plans/PlansPage')).PlansPage,
        }),
      },
      {
        path: '/plans/:id/:version',
        lazy: async () => ({
          Component: (await import('../features/plans/PlanDetailPage')).PlanDetailPage,
        }),
      },
      {
        path: '/library',
        element: <WorkoutLayout />,
        children: [
          { index: true, element: <WorkoutBrowse /> },
          { path: 'community/:id', element: <CommunityDetail /> },
          { path: 'new', element: <WorkoutEditorPage /> },
          { path: 'blocks', element: <LibraryList /> },
          { path: 'blocks/new', element: <WorkoutEditorPage kind="block" /> },
          { path: 'import', element: <ImportPage /> },
          { path: 'recycle-bin', element: <LibraryList recycle /> },
          { path: ':id/edit', element: <WorkoutEditorPage /> },
          {
            path: ':id/prepare',
            loader: ({ params }) =>
              redirect(`/library/${encodeURIComponent(params.id!)}`),
          },
          { path: ':id', element: <WorkoutDetail /> },
        ],
      },
      { path: '/rides', element: <ActivitiesPage /> },
      { path: '/performance', loader: () => redirect('/performance/fitness') },
      ...(['fitness', 'power-profile'] as const).map((tab) => ({
        path: `/performance/${tab}`,
        lazy: async () => {
          const { PerformancePage } =
            await import('../features/fitness/PerformancePage')
          return { element: <PerformancePage tab={tab} /> }
        },
      })),
      // The fitness views were a tab of Rides before the Athlete menu.
      {
        path: '/rides/fitness',
        loader: () => redirect('/performance/fitness'),
      },
      { path: '/rides/local/:id', element: <ActivityPage /> },
      { path: '/rides/:id', element: <ActivityPage /> },
      {
        path: '/social',
        lazy: async () => ({
          Component: (await import('../features/social/SocialPage')).SocialPage,
        }),
      },
      {
        path: '/social/people',
        lazy: async () => ({
          Component: (await import('../features/social/FriendsPanel')).FindPeoplePage,
        }),
      },
      {
        path: '/social/requests/:requestId',
        lazy: async () => ({
          Component: (await import('../features/social/FriendRequestPage')).FriendRequestPage,
        }),
      },
      {
        path: '/social/recent/:riderId/:id',
        lazy: async () => ({
          Component: (await import('../features/social/RecentRides')).RecentRidePage,
        }),
      },
      { path: '/devices', element: <DevicesPage /> },
      {
        path: '/changelog',
        lazy: async () => ({
          Component: (await import('../pages/ChangelogPage')).ChangelogPage,
        }),
      },
      { path: '/admin/:section?/:userId?', element: <AdminPage /> },
      {
        path: '/settings/invitations',
        element: <Navigate to="/admin/invitations" replace />,
      },
      { path: '/settings/:section?', element: <SettingsPage /> },
    ],
  },
  {
    element: (
      <RequireSession>
        <ProfileProvider>
          <RequireOnboarding>
            <Outlet />
          </RequireOnboarding>
        </ProfileProvider>
      </RequireSession>
    ),
    children: [
      {
        path: '/plans/:id/:version/print',
        lazy: async () => ({
          Component: (await import('../features/plans/PlanPrintPage'))
            .PlanPrintPage,
        }),
      },
    ],
  },
  // Public, so an unknown address looks the same with or without a session.
  { path: '*', element: <NotFoundPage /> },
]
export const router = createBrowserRouter([
  {
    element: <TrainingShell />,
    errorElement: <RouteErrorPage />,
    children: [{ path: '/training', element: <TrainingPage /> }, ...routes],
  },
])
