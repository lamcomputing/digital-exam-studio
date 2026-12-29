import { useEffect, useState } from 'react';
import type { Exam, ScoreReport, UserRole } from './types/exam';
import {
  deleteExamFromServer,
  fetchAdminExams,
  fetchAdminStatus,
  fetchExams,
  fetchResults,
  loginAdmin,
  logoutAdmin,
  saveExamsToServer,
} from './services/portalApi';
import { LoginScreen } from './components/LoginScreen';
import { GuestHome } from './components/GuestHome';
import { ExamPlayer } from './components/ExamPlayer';
import { ScoreReportView } from './components/ScoreReportView';
import { AdminPortal } from './components/AdminPortal';

type Screen = 'login' | 'guest_home' | 'player' | 'report' | 'admin';

export default function App() {
  const [screen, setScreen] = useState<Screen>('login');
  const [userName, setUserName] = useState<string>('Guest Candidate');
  const [userRole, setUserRole] = useState<UserRole>('guest');

  const [adminEnabled, setAdminEnabled] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState<string>('');

  // Public exams (sanitized, no answer keys) for Guests
  const [exams, setExams] = useState<Exam[]>([]);
  // Admin-only full exams & all results (fetched only after valid Admin Bearer login)
  const [adminExams, setAdminExams] = useState<Exam[]>([]);
  const [adminResults, setAdminResults] = useState<ScoreReport[]>([]);
  // Current browser-tab Guest session reports (returned by server upon submit)
  const [guestSessionResults, setGuestSessionResults] = useState<ScoreReport[]>([]);

  const [activeExam, setActiveExam] = useState<Exam | null>(null);
  const [initialPartIdx, setInitialPartIdx] = useState<number>(0);
  const [activeReport, setActiveReport] = useState<ScoreReport | null>(null);
  const [reportReturnScreen, setReportReturnScreen] = useState<'guest_home' | 'admin'>('guest_home');

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchExams().catch((err: unknown) => {
        if (active) {
          setLoadError(
            err instanceof Error ? err.message : 'Không thể kết nối máy chủ để tải đề thi.'
          );
        }
        return [] as Exam[];
      }),
      fetchAdminStatus().catch(() => ({ enabled: false })),
    ]).then(([loadedExams, status]) => {
      if (!active) return;
      setExams(loadedExams);
      setAdminEnabled(status.enabled);

      // Support ?autostart=1 for automated inspection/direct launch into Guest Home
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') {
        setScreen('guest_home');
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleEnterGuest = (name: string) => {
    setUserName(name);
    setUserRole('guest');
    setScreen('guest_home');
  };

  const handleLoginAdmin = async (name: string, password: string) => {
    await loginAdmin(password);
    const [fullExams, allResults] = await Promise.all([fetchAdminExams(), fetchResults()]);
    setUserName(name);
    setUserRole('admin');
    setAdminExams(fullExams);
    setAdminResults(allResults);
    setScreen('admin');
  };

  const handleSwitchRole = () => {
    if (userRole === 'admin') {
      logoutAdmin();
      setAdminExams([]);
      setAdminResults([]);
      fetchExams()
        .then((publicExams) => setExams(publicExams))
        .catch(() => {});
    }
    setUserRole('guest');
    setScreen('login');
  };

  const handleStartExam = (examId: string, startPartIdx = 0) => {
    const pool = userRole === 'admin' ? adminExams : exams;
    const found = pool.find((e) => e.id === examId) || exams.find((e) => e.id === examId);
    if (!found) return;
    const boundedPartIdx = Math.max(0, Math.min(startPartIdx, Math.max(0, found.parts.length - 1)));
    setActiveExam(found);
    setInitialPartIdx(boundedPartIdx);
    setScreen('player');
  };

  const handleSubmitComplete = (report: ScoreReport) => {
    setGuestSessionResults((prev) => [report, ...prev.filter((r) => r.id !== report.id)]);
    if (userRole === 'admin') {
      fetchResults()
        .then((allResults) => setAdminResults(allResults))
        .catch(() => {});
    }
    setActiveReport(report);
    setReportReturnScreen(userRole === 'admin' ? 'admin' : 'guest_home');
    setScreen('report');
  };

  const syncPublicExams = () => {
    fetchExams()
      .then((publicExams) => setExams(publicExams))
      .catch(() => {});
  };

  const handlePublishExam = async (exam: Exam) => {
    const updated = await saveExamsToServer(exam);
    setAdminExams(updated);
    syncPublicExams();
  };

  const handleImportExams = async (imported: Exam[]) => {
    const updated = await saveExamsToServer(imported);
    setAdminExams(updated);
    syncPublicExams();
  };

  const handleDeleteExam = async (examId: string) => {
    const updated = await deleteExamFromServer(examId);
    setAdminExams(updated);
    syncPublicExams();
  };

  if (screen === 'login') {
    return (
      <LoginScreen
        initialName={userName}
        examCount={exams.length}
        adminEnabled={adminEnabled}
        loadError={loadError}
        onEnterGuest={handleEnterGuest}
        onLoginAdmin={handleLoginAdmin}
      />
    );
  }

  if (screen === 'guest_home') {
    return (
      <GuestHome
        guestName={userName}
        exams={exams}
        recentResults={guestSessionResults}
        onStartExam={handleStartExam}
        onViewReport={(report) => {
          setActiveReport(report);
          setReportReturnScreen('guest_home');
          setScreen('report');
        }}
        onSwitchRole={handleSwitchRole}
      />
    );
  }

  if (screen === 'player' && activeExam) {
    return (
      <ExamPlayer
        exam={activeExam}
        guestName={userName}
        initialPartIdx={initialPartIdx}
        saveDraft={userRole !== 'admin'}
        onSubmitComplete={handleSubmitComplete}
        onExit={() => setScreen(userRole === 'admin' ? 'admin' : 'guest_home')}
      />
    );
  }

  if (screen === 'report' && activeReport) {
    return (
      <ScoreReportView
        report={activeReport}
        returnLabel={reportReturnScreen === 'admin' ? 'Về Cổng quản trị' : 'Về danh sách đề'}
        onBackToHome={() => setScreen(reportReturnScreen)}
        onRetake={(examId) => handleStartExam(examId)}
      />
    );
  }

  return (
    <AdminPortal
      adminName={userName}
      exams={adminExams}
      results={adminResults}
      onPublishExam={handlePublishExam}
      onImportExams={handleImportExams}
      onDeleteExam={handleDeleteExam}
      onPreviewExam={handleStartExam}
      onInspectReport={(report) => {
        setActiveReport(report);
        setReportReturnScreen('admin');
        setScreen('report');
      }}
      onResultsUpdated={setAdminResults}
      onSwitchRole={handleSwitchRole}
    />
  );
}
