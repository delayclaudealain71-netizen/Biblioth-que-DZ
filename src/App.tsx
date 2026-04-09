import React, { useState, useEffect, useRef } from 'react';
import { Html5QrcodeScanner } from 'html5-qrcode';
import { 
  Book, BookOpen, RotateCcw, Plus, Loader2, CheckCircle2, 
  AlertCircle, X, LayoutDashboard, Library as LibraryIcon, 
  History as HistoryIcon, ScanLine, Search, User, Calendar, Scan,
  Pencil, Trash2, Mail
} from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { motion, AnimatePresence } from 'motion/react';
import { format, differenceInDays, isAfter, subDays } from 'date-fns';
import { fr } from 'date-fns/locale';
import { QRCodeCanvas } from 'qrcode.react';
import { 
  auth, db, signInWithGoogle, handleFirestoreError, OperationType 
} from './firebase';
import { 
  onAuthStateChanged, User as FirebaseUser, signOut 
} from 'firebase/auth';
import { 
  collection, onSnapshot, query, orderBy, doc, setDoc, updateDoc, 
  addDoc, serverTimestamp, Timestamp, getDoc, runTransaction,
  where, getDocs, limit, deleteDoc
} from 'firebase/firestore';

import { 
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, AreaChart, Area
} from 'recharts';

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

type Tab = 'dashboard' | 'scanner' | 'library' | 'history';
type Mode = 'idle' | 'add' | 'loan' | 'return';

interface BookData {
  id: string;
  title: string;
  author: string;
  total_copies: number;
  available_copies: number;
}

interface Stats {
  total: number;
  available: number;
  loaned: number;
  overdue: number;
  trends: { date: string; count: number }[];
}

interface HistoryItem {
  id: string;
  book_id: string;
  book_title: string;
  book_author?: string;
  borrower_name: string;
  borrower_email?: string;
  loan_date: string;
  return_date: string | null;
}



class ErrorBoundary extends React.Component<any, any> {
  constructor(props: any) {
    super(props);
    (this as any).state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: any) {
    return { hasError: true, error };
  }

  componentDidCatch(error: any, errorInfo: any) {
    console.error("ErrorBoundary caught an error", error, errorInfo);
  }

  render() {
    if ((this as any).state.hasError) {
      return (
        <div className="min-h-screen bg-[#F5F5F0] flex items-center justify-center p-6">
          <div className="bg-white p-12 rounded-[40px] shadow-2xl max-w-md w-full text-center border border-red-100">
            <div className="w-20 h-20 bg-red-50 rounded-3xl flex items-center justify-center text-red-600 mx-auto mb-8">
              <AlertCircle size={40} />
            </div>
            <h1 className="text-2xl font-medium mb-4">Oups ! Quelque chose s'est mal passé.</h1>
            <p className="text-[#5A5A40] opacity-60 mb-8 italic">Une erreur inattendue est survenue. Veuillez rafraîchir la page.</p>
            <button 
              onClick={() => window.location.reload()}
              className="w-full bg-[#5A5A40] text-white rounded-full py-4 font-medium hover:bg-[#4A4A30] transition-all"
            >
              Rafraîchir la page
            </button>
            {process.env.NODE_ENV !== 'production' && (
              <pre className="mt-8 p-4 bg-red-50 text-red-700 text-left text-xs overflow-auto rounded-xl max-h-40">
                {(this as any).state.error?.message || String((this as any).state.error)}
              </pre>
            )}
          </div>
        </div>
      );
    }

    return (this as any).props.children;
  }
}

export default function AppWrapper() {
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}

function App() {
  const [activeTab, setActiveTab] = useState<Tab>('dashboard');
  const [mode, setMode] = useState<Mode>('idle');
  const [scannedId, setScannedId] = useState<string | null>(null);
  const [bookInfo, setBookInfo] = useState<BookData | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSearchingISBN, setIsSearchingISBN] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error', text: string } | null>(null);
  
  // Auth state
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isAuthReady, setIsAuthReady] = useState(false);

  // Data states
  const [stats, setStats] = useState<Stats | null>(null);
  const [books, setBooks] = useState<BookData[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const activeLoans = history.filter(l => !l.return_date);
  const [searchQuery, setSearchQuery] = useState('');
  const [showAddModal, setShowAddModal] = useState(false);
  const [showLoanModal, setShowLoanModal] = useState(false);
  const [showReturnModal, setShowReturnModal] = useState(false);
  const [showEditBookModal, setShowEditBookModal] = useState(false);
  const [editingBook, setEditingBook] = useState<BookData | null>(null);
  const [showEditLoanModal, setShowEditLoanModal] = useState(false);
  const [editingLoan, setEditingLoan] = useState<HistoryItem | null>(null);
  const [isDeleting, setIsDeleting] = useState<string | null>(null);
  const [isSendingEmail, setIsSendingEmail] = useState<string | null>(null);
  const [showQRModal, setShowQRModal] = useState(false);
  const [selectedQRBook, setSelectedQRBook] = useState<BookData | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string, type: 'book' | 'loan' } | null>(null);

  // Form states
  const [manualId, setManualId] = useState('');
  const [selectedBookId, setSelectedBookId] = useState('');
  const [selectedLoanId, setSelectedLoanId] = useState<string>('');
  const [loanDate, setLoanDate] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [copies, setCopies] = useState(1);
  const [borrowerName, setBorrowerName] = useState('');
  const [borrowerEmail, setBorrowerEmail] = useState('');

  const scannerRef = useRef<Html5QrcodeScanner | null>(null);

  // Auth Listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setUser(user);
      if (user) {
        // Check if user is admin
        try {
          const userDoc = await getDoc(doc(db, 'users', user.uid));
          if (userDoc.exists()) {
            setIsAdmin(userDoc.data().role === 'admin' || user.email === 'delayclaudealain71@gmail.com');
          } else {
            setIsAdmin(user.email === 'delayclaudealain71@gmail.com');
          }
        } catch (error) {
          console.error("Error checking admin status:", error);
          setIsAdmin(user.email === 'delayclaudealain71@gmail.com');
        }
      } else {
        setIsAdmin(false);
      }
      setIsAuthReady(true);
      setLoading(false);
    });
    return () => unsubscribe();
  }, []);

  // Firestore Listeners
  useEffect(() => {
    if (!isAuthReady || !user) return;

    setLoading(true);
    
    // Listen to books
    const unsubscribeBooks = onSnapshot(collection(db, 'books'), (snapshot) => {
      const booksData = snapshot.docs.map(doc => ({
        ...doc.data(),
        id: doc.id
      })) as BookData[];
      setBooks(booksData);
      setLoading(false);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'books'));

    // Listen to loans
    const unsubscribeLoans = onSnapshot(query(collection(db, 'loans'), orderBy('loan_date', 'desc')), (snapshot) => {
      const loansData = snapshot.docs.map(doc => {
        const data = doc.data();
        return {
          id: doc.id,
          book_id: data.book_id,
          borrower_name: data.borrower_name,
          borrower_email: data.borrower_email,
          loan_date: data.loan_date instanceof Timestamp ? data.loan_date.toDate().toISOString() : data.loan_date,
          return_date: data.return_date instanceof Timestamp ? data.return_date.toDate().toISOString() : data.return_date,
          book_title: data.book_title || 'Livre inconnu'
        };
      }) as unknown as HistoryItem[];
      setHistory(loansData);
    }, (error) => handleFirestoreError(error, OperationType.LIST, 'loans'));

    return () => {
      unsubscribeBooks();
      unsubscribeLoans();
    };
  }, [isAuthReady, user]);

  // Calculate Stats
  useEffect(() => {
    if (books.length === 0 && history.length === 0) {
      setStats({ total: 0, available: 0, loaned: 0, overdue: 0, trends: [] });
      return;
    }

    const total = books.reduce((acc, b) => acc + b.total_copies, 0);
    const available = books.reduce((acc, b) => acc + b.available_copies, 0);
    const active = history.filter(l => !l.return_date);
    const overdue = active.filter(l => differenceInDays(new Date(), new Date(l.loan_date)) > 28).length;

    // Trends for last 7 days
    const trends = [];
    for (let i = 6; i >= 0; i--) {
      const date = format(subDays(new Date(), i), 'yyyy-MM-dd');
      const count = history.filter(l => format(new Date(l.loan_date), 'yyyy-MM-dd') === date).length;
      trends.push({ date, count });
    }

    setStats({
      total,
      available,
      loaned: active.length,
      overdue,
      trends
    });
  }, [books, history]);

  useEffect(() => {
    if (activeTab === 'scanner' && mode !== 'idle' && !scannedId) {
      const scanner = new Html5QrcodeScanner(
        "reader",
        { fps: 10, qrbox: { width: 250, height: 250 } },
        /* verbose= */ false
      );
      
      scanner.render((decodedText) => {
        setScannedId(decodedText);
        scanner.clear();
        fetchBookInfo(decodedText);
      }, (error) => {
        // console.warn(error);
      });

      scannerRef.current = scanner;
    }

    return () => {
      if (scannerRef.current) {
        scannerRef.current.clear().catch(err => console.error("Failed to clear scanner", err));
      }
    };
  }, [activeTab, mode, scannedId]);

  useEffect(() => {
    if (message) {
      const timer = setTimeout(() => setMessage(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [message]);

  const handleLogin = async () => {
    try {
      await signInWithGoogle();
    } catch (err) {
      setMessage({ text: "Erreur lors de la connexion.", type: 'error' });
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      setActiveTab('dashboard');
    } catch (err) {
      console.error(err);
    }
  };

  const fetchBookInfo = async (id: string) => {
    setLoading(true);
    try {
      const bookDoc = await getDoc(doc(db, 'books', id));
      if (bookDoc.exists()) {
        setBookInfo({ ...bookDoc.data(), id: bookDoc.id } as BookData);
        if (mode !== 'return') setMode('loan');
      } else {
        setBookInfo(null);
        if (mode !== 'return') setMode('add');
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `books/${id}`);
    } finally {
      setLoading(false);
    }
  };

  const fetchBookByISBN = async () => {
    if (!manualId || manualId.length < 10) {
      setMessage({ text: "Veuillez entrer un code ISBN valide (10 ou 13 chiffres).", type: 'error' });
      return;
    }

    setIsSearchingISBN(true);
    setMessage(null);

    try {
      const response = await fetch(`https://www.googleapis.com/books/v1/volumes?q=isbn:${manualId}`);
      const data = await response.json();

      if (data.totalItems > 0) {
        const bookInfo = data.items[0].volumeInfo;
        setTitle(bookInfo.title || '');
        setAuthor(bookInfo.authors ? bookInfo.authors.join(', ') : '');
        setMessage({ text: "Données du livre récupérées avec succès !", type: 'success' });
      } else {
        setMessage({ text: "Aucun livre trouvé pour cet ISBN.", type: 'error' });
      }
    } catch (err) {
      console.error("Erreur lors de la recherche ISBN:", err);
      setMessage({ text: "Erreur lors de la connexion au service de recherche.", type: 'error' });
    } finally {
      setIsSearchingISBN(false);
    }
  };

  const handleAddBook = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalId = scannedId || manualId.trim();
    if (!finalId) {
      setMessage({ type: 'error', text: 'Un identifiant (code-barres) est requis.' });
      return;
    }

    const trimmedTitle = title.trim();
    const trimmedAuthor = author.trim();

    if (!trimmedTitle || !trimmedAuthor) {
      setMessage({ type: 'error', text: 'Le titre et l\'auteur sont obligatoires.' });
      return;
    }

    if (copies < 1) {
      setMessage({ type: 'error', text: 'La quantité doit être au moins de 1.' });
      return;
    }

    setIsSubmitting(true);
    try {
      const bookRef = doc(db, 'books', finalId);
      const bookSnap = await getDoc(bookRef);

      if (bookSnap.exists()) {
        const currentData = bookSnap.data();
        await updateDoc(bookRef, {
          total_copies: currentData.total_copies + copies,
          available_copies: currentData.available_copies + copies
        });
      } else {
        await setDoc(bookRef, {
          id: finalId,
          title: trimmedTitle,
          author: trimmedAuthor,
          total_copies: copies,
          available_copies: copies,
          created_at: serverTimestamp()
        });
      }

      setMessage({ text: "Livre enregistré avec succès !", type: 'success' });
      reset();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `books/${finalId}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalBookId = scannedId || selectedBookId;
    if (!finalBookId) {
      setMessage({ type: 'error', text: 'Veuillez sélectionner un livre.' });
      return;
    }

    const trimmedBorrower = borrowerName.trim();
    const trimmedEmail = borrowerEmail.trim();
    if (!trimmedBorrower) {
      setMessage({ type: 'error', text: 'Le nom de l\'emprunteur est obligatoire.' });
      return;
    }

    setIsSubmitting(true);
    try {
      await runTransaction(db, async (transaction) => {
        const bookRef = doc(db, 'books', finalBookId);
        const bookSnap = await transaction.get(bookRef);

        if (!bookSnap.exists()) throw new Error("Livre non trouvé");
        const bookData = bookSnap.data();

        if (bookData.available_copies <= 0) throw new Error("Plus de copies disponibles");

        // Create loan
        const loanRef = doc(collection(db, 'loans'));
        transaction.set(loanRef, {
          book_id: finalBookId,
          book_title: bookData.title,
          borrower_name: trimmedBorrower,
          borrower_email: trimmedEmail || null,
          loan_date: Timestamp.fromDate(new Date(loanDate)),
          return_date: null
        });

        // Update book availability
        transaction.update(bookRef, {
          available_copies: bookData.available_copies - 1
        });
      });

      setMessage({ text: "Emprunt enregistré !", type: 'success' });
      reset();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'loans');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    const finalLoanId = selectedLoanId;
    const finalBookId = scannedId;

    if (!finalLoanId && !finalBookId) {
      setMessage({ type: 'error', text: 'Veuillez sélectionner un emprunt ou scanner un livre.' });
      return;
    }

    setIsSubmitting(true);
    try {
      await runTransaction(db, async (transaction) => {
        let loanIdToUse = finalLoanId?.toString();
        
        if (finalBookId && !finalLoanId) {
          // Find active loan for this book
          const q = query(collection(db, 'loans'), where('book_id', '==', finalBookId), where('return_date', '==', null));
          const snap = await getDocs(q);
          if (snap.empty) throw new Error("Aucun emprunt actif trouvé pour ce livre");
          loanIdToUse = snap.docs[0].id;
        }

        if (!loanIdToUse) throw new Error("Emprunt non trouvé");

        const loanRef = doc(db, 'loans', loanIdToUse);
        const loanSnap = await transaction.get(loanRef);

        if (!loanSnap.exists()) throw new Error("Emprunt non trouvé");
        const loanData = loanSnap.data();

        if (loanData.return_date) throw new Error("Déjà retourné");

        const bookRef = doc(db, 'books', loanData.book_id);
        const bookSnap = await transaction.get(bookRef);

        // Update loan
        transaction.update(loanRef, {
          return_date: serverTimestamp()
        });

        // Update book availability
        if (bookSnap.exists()) {
          transaction.update(bookRef, {
            available_copies: bookSnap.data().available_copies + 1
          });
        }
      });

      setMessage({ text: "Retour enregistré !", type: 'success' });
      reset();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `loans/${selectedLoanId}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteBook = async (bookId: string) => {
    try {
      await deleteDoc(doc(db, 'books', bookId));
      setMessage({ type: 'success', text: 'Livre supprimé avec succès' });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `books/${bookId}`);
    }
  };

  const handleEditBook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBook) return;
    setIsSubmitting(true);
    try {
      const bookRef = doc(db, 'books', editingBook.id);
      const diff = copies - editingBook.total_copies;
      await updateDoc(bookRef, {
        title,
        author,
        total_copies: copies,
        available_copies: editingBook.available_copies + diff
      });
      setMessage({ type: 'success', text: 'Livre mis à jour avec succès' });
      setShowEditBookModal(false);
      reset();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `books/${editingBook.id}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDeleteLoan = async (loanId: string) => {
    try {
      const loan = history.find(l => l.id === loanId);
      if (!loan) return;

      await runTransaction(db, async (transaction) => {
        const loanRef = doc(db, 'loans', loanId);
        const bookRef = doc(db, 'books', loan.book_id);
        const bookSnap = await transaction.get(bookRef);

        if (bookSnap.exists()) {
          const bookData = bookSnap.data();
          // If the loan was not returned, we need to increment available_copies
          if (!loan.return_date) {
            transaction.update(bookRef, {
              available_copies: bookData.available_copies + 1
            });
          }
        }
        transaction.delete(loanRef);
      });

      setMessage({ type: 'success', text: 'Enregistrement supprimé avec succès' });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `loans/${loanId}`);
    }
  };

  const handleEditLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLoan) return;
    setIsSubmitting(true);
    try {
      const loanRef = doc(db, 'loans', editingLoan.id);
      await updateDoc(loanRef, {
        borrower_name: borrowerName,
        borrower_email: borrowerEmail.trim() || null,
      });
      setMessage({ type: 'success', text: 'Enregistrement mis à jour avec succès' });
      setShowEditLoanModal(false);
      reset();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `loans/${editingLoan.id}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const sendReminder = async (item: HistoryItem) => {
    if (isSendingEmail) return;
    setIsSendingEmail(item.id);
    try {
      const response = await fetch('/api/send-reminder', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          borrowerName: item.borrower_name,
          borrowerEmail: item.borrower_email,
          bookTitle: item.book_title,
          loanDate: format(new Date(item.loan_date), 'dd MMMM yyyy', { locale: fr })
        })
      });

      const data = await response.json();
      if (response.ok) {
        setMessage({ type: 'success', text: 'Rappels envoyés avec succès !' });
      } else {
        setMessage({ type: 'error', text: data.error || 'Erreur lors de l\'envoi des rappels' });
      }
    } catch (error) {
      console.error("Error sending reminder:", error);
      setMessage({ type: 'error', text: 'Erreur réseau lors de l\'envoi du rappel' });
    } finally {
      setIsSendingEmail(null);
    }
  };

  const reset = () => {
    setMode('idle');
    setScannedId(null);
    setBookInfo(null);
    setTitle('');
    setAuthor('');
    setCopies(1);
    setBorrowerName('');
    setBorrowerEmail('');
    setManualId('');
    setSelectedBookId('');
    setSelectedLoanId('');
    setLoanDate(format(new Date(), 'yyyy-MM-dd'));
    setShowAddModal(false);
    setShowLoanModal(false);
    setShowReturnModal(false);
    setEditingBook(null);
    setEditingLoan(null);
    setShowEditBookModal(false);
    setShowEditLoanModal(false);
    setIsDeleting(null);
    setShowDeleteConfirm(false);
    setDeleteTarget(null);
  };

  const filteredBooks = books.filter(b => 
    b.title.toLowerCase().includes(searchQuery.toLowerCase()) || 
    b.author.toLowerCase().includes(searchQuery.toLowerCase())
  );

  if (!isAuthReady) {
    return (
      <div className="min-h-screen bg-[#F5F5F0] flex items-center justify-center">
        <Loader2 className="animate-spin text-[#5A5A40]" size={48} />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-[#F5F5F0] flex items-center justify-center p-6">
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-white p-12 rounded-[40px] shadow-2xl max-w-md w-full text-center border border-black/5"
        >
          <div className="w-20 h-20 bg-[#5A5A40] rounded-3xl flex items-center justify-center text-white mx-auto mb-8 shadow-lg shadow-[#5A5A40]/20">
            <Book size={40} />
          </div>
          <h1 className="text-4xl font-light tracking-tight mb-4">Bibliothèque Privée</h1>
          <p className="text-[#5A5A40] opacity-60 mb-12 italic">Veuillez vous connecter pour accéder à votre collection sécurisée.</p>
          <button 
            onClick={handleLogin}
            className="w-full bg-[#5A5A40] text-white rounded-full py-5 text-lg font-medium hover:bg-[#4A4A30] transition-all shadow-xl shadow-[#5A5A40]/20 flex items-center justify-center gap-3"
          >
            <User size={24} />
            Se connecter avec Google
          </button>
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F5F5F0] text-[#1A1A1A] font-serif flex flex-col md:flex-row">
      {/* Sidebar Navigation */}
      <nav className="w-full md:w-24 bg-white border-b md:border-b-0 md:border-r border-black/5 flex md:flex-col items-center justify-around md:justify-center gap-8 p-4 md:p-0 z-50">
        <div className="hidden md:flex mb-auto pt-8">
          <div className="w-12 h-12 bg-[#5A5A40] rounded-2xl flex items-center justify-center text-white">
            <Book size={24} />
          </div>
        </div>
        
        <button 
          onClick={() => setActiveTab('dashboard')}
          className={cn(
            "p-3 rounded-2xl transition-all",
            activeTab === 'dashboard' ? "bg-[#5A5A40] text-white shadow-lg shadow-[#5A5A40]/20" : "text-[#5A5A40] hover:bg-[#F5F5F0]"
          )}
        >
          <LayoutDashboard size={24} />
        </button>
        
        <button 
          onClick={() => setActiveTab('scanner')}
          className={cn(
            "p-3 rounded-2xl transition-all",
            activeTab === 'scanner' ? "bg-[#5A5A40] text-white shadow-lg shadow-[#5A5A40]/20" : "text-[#5A5A40] hover:bg-[#F5F5F0]"
          )}
        >
          <ScanLine size={24} />
        </button>
 
        <button 
          onClick={() => setActiveTab('library')}
          className={cn(
            "p-3 rounded-2xl transition-all",
            activeTab === 'library' ? "bg-[#5A5A40] text-white shadow-lg shadow-[#5A5A40]/20" : "text-[#5A5A40] hover:bg-[#F5F5F0]"
          )}
        >
          <LibraryIcon size={24} />
        </button>
 
        <button 
          onClick={() => setActiveTab('history')}
          className={cn(
            "p-3 rounded-2xl transition-all",
            activeTab === 'history' ? "bg-[#5A5A40] text-white shadow-lg shadow-[#5A5A40]/20" : "text-[#5A5A40] hover:bg-[#F5F5F0]"
          )}
        >
          <HistoryIcon size={24} />
        </button>
 
        <div className="hidden md:flex mt-auto pb-8">
          <button 
            onClick={handleLogout}
            className="w-10 h-10 rounded-full bg-[#F5F5F0] border border-black/5 flex items-center justify-center text-[#5A5A40] hover:bg-red-50 hover:text-red-600 transition-colors"
            title="Se déconnecter"
          >
            <User size={18} />
          </button>
        </div>
      </nav>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-6 md:p-12">
        <div className="max-w-5xl mx-auto">
          <AnimatePresence mode="wait">
            {message && (
              <motion.div 
                initial={{ opacity: 0, y: -20 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -20 }}
                className={cn(
                  "mb-8 p-4 rounded-2xl flex items-center gap-3",
                  message.type === 'success' ? "bg-emerald-50 text-emerald-700 border border-emerald-100" : "bg-red-50 text-red-700 border border-red-100"
                )}
              >
                {message.type === 'success' ? <CheckCircle2 size={20} /> : <AlertCircle size={20} />}
                <span className="flex-1">{message.text}</span>
                <button onClick={() => setMessage(null)} className="opacity-50 hover:opacity-100 transition-opacity">
                  <X size={16} />
                </button>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence mode="wait">
            {activeTab === 'dashboard' && (
              <motion.div 
                key="dashboard"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="space-y-12"
              >
                <header>
                  <h1 className="text-5xl font-light mb-2 tracking-tight">Tableau de Bord</h1>
                  <p className="italic text-[#5A5A40] opacity-60">Aperçu de votre collection littéraire</p>
                </header>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                  <motion.div 
                    whileHover={{ y: -5 }}
                    className="bg-white p-8 rounded-[32px] border border-black/5 shadow-sm"
                  >
                    <p className="text-xs uppercase tracking-widest text-[#5A5A40] mb-4">Total Livres</p>
                    <p className="text-6xl font-light">{stats?.total || 0}</p>
                  </motion.div>
                  <motion.div 
                    whileHover={{ y: -5 }}
                    className="bg-white p-8 rounded-[32px] border border-black/5 shadow-sm"
                  >
                    <p className="text-xs uppercase tracking-widest text-[#5A5A40] mb-4">Disponibles</p>
                    <p className="text-6xl font-light text-emerald-600">{stats?.available || 0}</p>
                  </motion.div>
                  <motion.div 
                    whileHover={{ y: -5 }}
                    className="bg-white p-8 rounded-[32px] border border-black/5 shadow-sm"
                  >
                    <p className="text-xs uppercase tracking-widest text-[#5A5A40] mb-4">En Emprunt</p>
                    <p className="text-6xl font-light text-amber-600">{stats?.loaned || 0}</p>
                  </motion.div>
                  <motion.div 
                    whileHover={{ y: -5 }}
                    className="bg-white p-8 rounded-[32px] border border-black/5 shadow-sm"
                  >
                    <p className="text-xs uppercase tracking-widest text-[#5A5A40] mb-4">En Retard</p>
                    <p className="text-6xl font-light text-red-600">{stats?.overdue || 0}</p>
                  </motion.div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <div className="bg-white p-8 rounded-[32px] border border-black/5 shadow-sm">
                    <h3 className="text-2xl font-medium mb-8">Tendances des Emprunts</h3>
                    <div className="h-[300px] w-full">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={stats?.trends || []}>
                          <defs>
                            <linearGradient id="colorCount" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="5%" stopColor="#5A5A40" stopOpacity={0.3}/>
                              <stop offset="95%" stopColor="#5A5A40" stopOpacity={0}/>
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#00000010" />
                          <XAxis 
                            dataKey="date" 
                            axisLine={false} 
                            tickLine={false} 
                            tick={{ fontSize: 10, fill: '#5A5A40' }}
                            tickFormatter={(str) => format(new Date(str), 'dd MMM', { locale: fr })}
                          />
                          <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: '#5A5A40' }} />
                          <Tooltip 
                            contentStyle={{ borderRadius: '16px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)' }}
                            labelFormatter={(str) => format(new Date(str), 'dd MMMM yyyy', { locale: fr })}
                          />
                          <Area 
                            type="monotone" 
                            dataKey="count" 
                            stroke="#5A5A40" 
                            strokeWidth={3}
                            fillOpacity={1} 
                            fill="url(#colorCount)" 
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="bg-white p-8 rounded-[32px] border border-black/5 shadow-sm">
                    <div className="flex items-center justify-between mb-8">
                      <h3 className="text-2xl font-medium">Activités Récentes</h3>
                      <button onClick={() => setActiveTab('history')} className="text-sm uppercase tracking-widest text-[#5A5A40] hover:text-black transition-colors">Voir tout</button>
                    </div>
                    <div className="space-y-4">
                      {history.slice(0, 5).map(item => (
                        <div key={item.id} className="flex items-center justify-between p-4 rounded-2xl bg-[#F5F5F0]/50 border border-black/5">
                          <div className="flex items-center gap-4">
                            <div className={cn(
                              "w-10 h-10 rounded-full flex items-center justify-center",
                              item.return_date ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
                            )}>
                              {item.return_date ? <RotateCcw size={18} /> : <BookOpen size={18} />}
                            </div>
                            <div>
                              <p className="font-medium">{item.book_title}</p>
                              <p className="text-sm text-[#5A5A40] italic">{item.borrower_name}</p>
                            </div>
                          </div>
                          <div className="text-right">
                            <p className="text-xs uppercase tracking-widest text-[#5A5A40] opacity-60">
                              {format(new Date(item.loan_date), 'dd MMM', { locale: fr })}
                            </p>
                            <p className="text-xs font-medium">
                              {item.return_date ? "Rendu" : "En cours"}
                            </p>
                          </div>
                        </div>
                      ))}
                      {history.length === 0 && (
                        <p className="text-center py-8 italic text-[#5A5A40]">Aucune activité récente</p>
                      )}
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {activeTab === 'scanner' && (
              <motion.div 
                key="scanner"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="max-w-2xl mx-auto"
              >
                <header className="mb-12 text-center">
                  <h1 className="text-5xl font-light mb-4 tracking-tight">Scanner</h1>
                  <p className="text-sm uppercase tracking-widest text-[#5A5A40] opacity-80">Actions Rapides par QR</p>
                </header>

                {mode === 'idle' ? (
                  <div className="grid grid-cols-1 gap-4">
                    <button 
                      onClick={() => setMode('add')}
                      className="group bg-white p-8 rounded-[32px] shadow-sm hover:shadow-md transition-all flex items-center justify-between border border-black/5"
                    >
                      <div className="flex items-center gap-6">
                        <div className="w-16 h-16 rounded-full bg-[#5A5A40] text-white flex items-center justify-center group-hover:scale-110 transition-transform">
                          <Plus size={32} />
                        </div>
                        <div className="text-left">
                          <h3 className="text-2xl font-medium">Nouvel Achat</h3>
                          <p className="text-[#5A5A40] opacity-60 italic">Scanner pour ajouter au stock</p>
                        </div>
                      </div>
                    </button>

                    <button 
                      onClick={() => setMode('loan')}
                      className="group bg-white p-8 rounded-[32px] shadow-sm hover:shadow-md transition-all flex items-center justify-between border border-black/5"
                    >
                      <div className="flex items-center gap-6">
                        <div className="w-16 h-16 rounded-full bg-[#1A1A1A] text-white flex items-center justify-center group-hover:scale-110 transition-transform">
                          <BookOpen size={32} />
                        </div>
                        <div className="text-left">
                          <h3 className="text-2xl font-medium">Enregistrer Emprunt</h3>
                          <p className="text-[#5A5A40] opacity-60 italic">Scanner le livre à prêter</p>
                        </div>
                      </div>
                    </button>

                    <button 
                      onClick={() => setMode('return')}
                      className="group bg-white p-8 rounded-[32px] shadow-sm hover:shadow-md transition-all flex items-center justify-between border border-black/5"
                    >
                      <div className="flex items-center gap-6">
                        <div className="w-16 h-16 rounded-full bg-[#8E9299] text-white flex items-center justify-center group-hover:scale-110 transition-transform">
                          <RotateCcw size={32} />
                        </div>
                        <div className="text-left">
                          <h3 className="text-2xl font-medium">Enregistrer Retour</h3>
                          <p className="text-[#5A5A40] opacity-60 italic">Scanner le livre rendu</p>
                        </div>
                      </div>
                    </button>
                  </div>
                ) : (
                  <div className="bg-white p-8 rounded-[32px] shadow-sm border border-black/5 animate-in fade-in zoom-in-95 duration-300">
                    <div className="flex items-center justify-between mb-8">
                      <h2 className="text-3xl font-light">
                        {mode === 'add' && "Ajout de Livre"}
                        {mode === 'loan' && "Nouvel Emprunt"}
                        {mode === 'return' && "Retour de Livre"}
                      </h2>
                      <button 
                        onClick={reset}
                        className="text-[#5A5A40] hover:text-black transition-colors flex items-center gap-2 text-sm uppercase tracking-widest"
                      >
                        <X size={16} /> Annuler
                      </button>
                    </div>

                    {!scannedId ? (
                      <div className="space-y-6">
                        <div id="reader" className="overflow-hidden rounded-2xl border-2 border-dashed border-[#5A5A40]/20"></div>
                        <p className="text-center text-[#5A5A40] italic">Veuillez placer le code QR dans le cadre</p>
                      </div>
                    ) : (
                      <div className="space-y-8">
                        {loading ? (
                          <div className="flex flex-col items-center justify-center py-12">
                            <Loader2 className="animate-spin text-[#5A5A40] mb-4" size={48} />
                            <p className="italic text-[#5A5A40]">Recherche des informations...</p>
                          </div>
                        ) : (
                          <>
                            {mode === 'add' && (
                              <form onSubmit={handleAddBook} className="space-y-6">
                                {bookInfo && (
                                  <div className="bg-blue-50 p-4 rounded-xl border border-blue-100 text-blue-700 text-sm italic mb-4">
                                    Ce livre est déjà dans la base. Vous pouvez augmenter le stock en ajoutant des exemplaires.
                                  </div>
                                )}
                                <div className="space-y-4">
                                  <div>
                                    <label className="block text-xs uppercase tracking-widest text-[#5A5A40] mb-2">Titre du Livre</label>
                                    <input 
                                      type="text" 
                                      value={title} 
                                      onChange={(e) => setTitle(e.target.value)}
                                      required
                                      className="w-full bg-[#F5F5F0] border-none rounded-xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all"
                                      placeholder="L'Étranger"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-xs uppercase tracking-widest text-[#5A5A40] mb-2">Auteur</label>
                                    <input 
                                      type="text" 
                                      value={author} 
                                      onChange={(e) => setAuthor(e.target.value)}
                                      required
                                      className="w-full bg-[#F5F5F0] border-none rounded-xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all"
                                      placeholder="Albert Camus"
                                    />
                                  </div>
                                  <div>
                                    <label className="block text-xs uppercase tracking-widest text-[#5A5A40] mb-2">Quantité</label>
                                    <input 
                                      type="number" 
                                      min="1"
                                      value={copies} 
                                      onChange={(e) => setCopies(parseInt(e.target.value))}
                                      required
                                      className="w-full bg-[#F5F5F0] border-none rounded-xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all"
                                    />
                                  </div>
                                </div>
                                <button 
                                  type="submit"
                                  disabled={isSubmitting}
                                  className="w-full bg-[#5A5A40] text-white rounded-full py-4 text-lg hover:bg-[#4A4A30] transition-colors shadow-lg shadow-[#5A5A40]/20 flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed"
                                >
                                  {isSubmitting && <Loader2 className="animate-spin" size={20} />}
                                  Enregistrer le Livre
                                </button>
                              </form>
                            )}

                            {mode === 'loan' && (
                              <div className="space-y-8">
                                {bookInfo ? (
                                  <div className="bg-[#F5F5F0] p-6 rounded-2xl border border-black/5">
                                    <h4 className="text-2xl mb-1">{bookInfo.title}</h4>
                                    <p className="text-[#5A5A40] italic mb-4">{bookInfo.author}</p>
                                    <div className="flex items-center gap-4 text-sm uppercase tracking-widest text-[#5A5A40] opacity-60">
                                      <span>Disponibles: {bookInfo.available_copies} / {bookInfo.total_copies}</span>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="bg-red-50 p-6 rounded-2xl border border-red-100 text-red-700">
                                    Livre non répertorié. Veuillez l'ajouter d'abord.
                                  </div>
                                )}

                                {bookInfo && bookInfo.available_copies > 0 && (
                                  <form onSubmit={handleLoan} className="space-y-6">
                                    <div>
                                      <label className="block text-xs uppercase tracking-widest text-[#5A5A40] mb-2">Nom de l'Emprunteur</label>
                                      <input 
                                        type="text" 
                                        value={borrowerName} 
                                        onChange={(e) => setBorrowerName(e.target.value)}
                                        required
                                        className="w-full bg-[#F5F5F0] border-none rounded-xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all"
                                        placeholder="Jean Dupont"
                                      />
                                    </div>
                                    <div>
                                      <label className="block text-xs uppercase tracking-widest text-[#5A5A40] mb-2">Email de l'Emprunteur (Optionnel)</label>
                                      <input 
                                        type="email" 
                                        value={borrowerEmail} 
                                        onChange={(e) => setBorrowerEmail(e.target.value)}
                                        className="w-full bg-[#F5F5F0] border-none rounded-xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all"
                                        placeholder="jean.dupont@email.com"
                                      />
                                    </div>
                                    <button 
                                      type="submit"
                                      disabled={isSubmitting}
                                      className="w-full bg-[#1A1A1A] text-white rounded-full py-4 text-lg hover:bg-black transition-colors shadow-lg shadow-black/20 flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed"
                                    >
                                      {isSubmitting && <Loader2 className="animate-spin" size={20} />}
                                      Valider l'Emprunt
                                    </button>
                                  </form>
                                )}
                              </div>
                            )}

                            {mode === 'return' && (
                              <div className="space-y-8">
                                {bookInfo ? (
                                  <div className="bg-[#F5F5F0] p-6 rounded-2xl border border-black/5">
                                    <h4 className="text-2xl mb-1">{bookInfo.title}</h4>
                                    <p className="text-[#5A5A40] italic mb-4">{bookInfo.author}</p>
                                  </div>
                                ) : (
                                  <div className="bg-red-50 p-6 rounded-2xl border border-red-100 text-red-700">
                                    Livre non reconnu.
                                  </div>
                                )}

                                {bookInfo && (
                                  <form onSubmit={handleReturn} className="space-y-6">
                                    <p className="text-center italic text-[#5A5A40]">Confirmer le retour de cet exemplaire ?</p>
                                    <button 
                                      type="submit"
                                      disabled={isSubmitting}
                                      className="w-full bg-[#8E9299] text-white rounded-full py-4 text-lg hover:bg-[#7E8289] transition-colors shadow-lg shadow-gray-400/20 flex items-center justify-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed"
                                    >
                                      {isSubmitting && <Loader2 className="animate-spin" size={20} />}
                                      Valider le Retour
                                    </button>
                                  </form>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            )}

            {activeTab === 'library' && (
              <motion.div 
                key="library"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="space-y-8"
              >
                <header className="flex flex-col md:flex-row md:items-center justify-between gap-6">
                  <div>
                    <h1 className="text-5xl font-light mb-2 tracking-tight">La Collection</h1>
                    <p className="italic text-[#5A5A40] opacity-60">Explorez votre inventaire complet</p>
                  </div>
                  <div className="flex items-center gap-4 w-full md:w-auto">
                    <button
                      onClick={() => {
                        setShowReturnModal(true);
                      }}
                      className="bg-white text-[#5A5A40] border border-[#5A5A40]/20 px-6 py-4 rounded-2xl flex items-center gap-2 hover:bg-[#F5F5F0] transition-colors shadow-sm whitespace-nowrap"
                    >
                      <RotateCcw size={20} />
                      <span>Nouveau Retour</span>
                    </button>
                    <button
                      onClick={() => setShowLoanModal(true)}
                      className="bg-white text-[#5A5A40] border border-[#5A5A40]/20 px-6 py-4 rounded-2xl flex items-center gap-2 hover:bg-[#F5F5F0] transition-colors shadow-sm whitespace-nowrap"
                    >
                      <BookOpen size={20} />
                      <span>Nouvel Emprunt</span>
                    </button>
                    <button
                      onClick={() => setShowAddModal(true)}
                      className="bg-[#5A5A40] text-white px-6 py-4 rounded-2xl flex items-center gap-2 hover:bg-[#4A4A30] transition-colors shadow-lg shadow-[#5A5A40]/20 whitespace-nowrap"
                    >
                      <Plus size={20} />
                      <span>Nouveau Livre</span>
                    </button>
                    <div className="relative group w-full md:w-80">
                      <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5A5A40] opacity-40 group-focus-within:opacity-100 transition-opacity" size={20} />
                      <input 
                        type="text" 
                        placeholder="Rechercher un titre, un auteur..." 
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="bg-white border border-black/5 rounded-2xl py-4 pl-12 pr-6 w-full focus:ring-2 focus:ring-[#5A5A40]/20 transition-all outline-none shadow-sm"
                      />
                    </div>
                  </div>
                </header>

                {loading ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {[1, 2, 3, 4, 5, 6].map(i => (
                      <div key={i} className="bg-white p-6 rounded-[32px] border border-black/5 animate-pulse">
                        <div className="flex justify-between items-start mb-6">
                          <div className="w-12 h-16 bg-[#F5F5F0] rounded-lg"></div>
                          <div className="w-20 h-6 bg-[#F5F5F0] rounded-full"></div>
                        </div>
                        <div className="h-6 bg-[#F5F5F0] rounded w-3/4 mb-2"></div>
                        <div className="h-4 bg-[#F5F5F0] rounded w-1/2 mb-6"></div>
                        <div className="pt-6 border-t border-black/5 flex justify-between">
                          <div className="w-12 h-8 bg-[#F5F5F0] rounded"></div>
                          <div className="w-12 h-8 bg-[#F5F5F0] rounded"></div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {filteredBooks.map(book => (
                      <motion.div 
                        key={book.id}
                        layout
                        whileHover={{ y: -5 }}
                        className="bg-white p-6 rounded-[32px] border border-black/5 shadow-sm hover:shadow-md transition-all group"
                      >
                        <div className="flex justify-between items-start mb-6">
                          <div className="w-12 h-16 bg-[#F5F5F0] rounded-lg border border-black/5 flex items-center justify-center text-[#5A5A40] group-hover:bg-[#5A5A40] group-hover:text-white transition-colors">
                            <Book size={24} />
                          </div>
                          <div className={cn(
                            "px-3 py-1 rounded-full text-[10px] uppercase tracking-widest font-bold",
                            book.available_copies > 0 ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"
                          )}>
                            {book.available_copies > 0 ? "Disponible" : "Épuisé"}
                          </div>
                        </div>
                        <h3 className="text-xl font-medium mb-1 line-clamp-1">{book.title}</h3>
                        <p className="text-[#5A5A40] italic mb-6">{book.author}</p>
                        <div className="flex items-center justify-between pt-6 border-t border-black/5">
                          <div>
                            <p className="text-[10px] uppercase tracking-widest text-[#5A5A40] opacity-40">Stock</p>
                            <p className="text-lg font-medium">{book.total_copies}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-[10px] uppercase tracking-widest text-[#5A5A40] opacity-40">Dispo</p>
                            <p className="text-lg font-medium text-emerald-600">{book.available_copies}</p>
                          </div>
                        </div>
                        <div className="mt-4 pt-4 border-t border-black/5 flex justify-between items-center">
                          {isAdmin ? (
                            <div className="flex gap-4">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setEditingBook(book);
                                  setTitle(book.title);
                                  setAuthor(book.author);
                                  setCopies(book.total_copies);
                                  setShowEditBookModal(true);
                                }}
                                className="text-indigo-600 hover:text-indigo-800 flex items-center gap-2 text-xs font-medium transition-colors"
                                title="Modifier"
                              >
                                <Pencil size={14} />
                                Modifier
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteTarget({ id: book.id, type: 'book' });
                                  setShowDeleteConfirm(true);
                                }}
                                className="text-rose-600 hover:text-rose-800 flex items-center gap-2 text-xs font-medium transition-colors"
                                title="Supprimer"
                              >
                                <Trash2 size={14} />
                                Supprimer
                              </button>
                            </div>
                          ) : (
                            <div />
                          )}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedQRBook(book);
                              setShowQRModal(true);
                            }}
                            className="text-[#5A5A40] hover:text-[#4A4A30] flex items-center gap-2 text-xs font-medium transition-colors"
                          >
                            <Scan size={14} />
                            Générer QR Code
                          </button>
                        </div>
                      </motion.div>
                    ))}
                    {filteredBooks.length === 0 && (
                      <div className="col-span-full py-24 text-center bg-white rounded-[32px] border border-black/5 border-dashed">
                        <p className="italic text-[#5A5A40]">Aucun livre trouvé dans la collection</p>
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            )}

            {activeTab === 'history' && (
              <motion.div 
                key="history"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                className="space-y-8"
              >
                <header>
                  <h1 className="text-5xl font-light mb-2 tracking-tight">Historique</h1>
                  <p className="italic text-[#5A5A40] opacity-60">Journal complet des transactions de la bibliothèque.</p>
                </header>

                {loading ? (
                  <div className="space-y-4">
                    {[1, 2, 3, 4, 5].map(i => (
                      <div key={i} className="h-20 bg-white rounded-2xl border border-black/5 animate-pulse"></div>
                    ))}
                  </div>
                ) : (
                  <div className="bg-white rounded-[32px] border border-black/5 shadow-sm overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left">
                        <thead>
                          <tr className="border-b border-black/5">
                            <th className="px-8 py-6 text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold">Livre</th>
                            <th className="px-8 py-6 text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold">Emprunteur</th>
                            <th className="px-8 py-6 text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold">Dates</th>
                            <th className="px-8 py-6 text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold">Statut</th>
                            {isAdmin && <th className="px-8 py-6 text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold">Actions</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-black/5">
                          {history.map(item => (
                            <tr key={item.id} className="hover:bg-[#F5F5F0]/30 transition-colors group">
                              <td className="px-8 py-6">
                                <p className="font-medium group-hover:text-[#5A5A40] transition-colors">{item.book_title}</p>
                                <p className="text-[10px] font-mono text-[#5A5A40] opacity-40">{item.book_id}</p>
                              </td>
                              <td className="px-8 py-6 italic text-[#5A5A40]">
                                <p className="font-medium not-italic text-black">{item.borrower_name}</p>
                                {item.borrower_email && <p className="text-xs opacity-60">{item.borrower_email}</p>}
                              </td>
                              <td className="px-8 py-6">
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-2 text-xs text-[#5A5A40]">
                                    <Calendar size={12} className="opacity-40" />
                                    <span>Prêt: {format(new Date(item.loan_date), 'dd MMM yyyy', { locale: fr })}</span>
                                  </div>
                                  {item.return_date && (
                                    <div className="flex items-center gap-2 text-xs text-emerald-600">
                                      <RotateCcw size={12} className="opacity-40" />
                                      <span>Retour: {format(new Date(item.return_date), 'dd MMM yyyy', { locale: fr })}</span>
                                    </div>
                                  )}
                                </div>
                              </td>
                              <td className="px-8 py-6">
                                {(() => {
                                  const isOverdue = !item.return_date && differenceInDays(new Date(), new Date(item.loan_date)) > 28;
                                  return (
                                    <span className={cn(
                                      "px-3 py-1 rounded-full text-[10px] uppercase tracking-widest font-bold inline-block",
                                      item.return_date 
                                        ? "bg-emerald-50 text-emerald-700" 
                                        : isOverdue 
                                          ? "bg-red-50 text-red-700 border border-red-100" 
                                          : "bg-amber-50 text-amber-700"
                                    )}>
                                      {item.return_date ? "Rendu" : isOverdue ? "En retard" : "En cours"}
                                    </span>
                                  );
                                })()}
                              </td>
                              {isAdmin && (
                                <td className="px-8 py-6">
                                  <div className="flex gap-2">
                                    {!item.return_date && differenceInDays(new Date(), new Date(item.loan_date)) > 28 && (
                                      <button
                                        onClick={() => sendReminder(item)}
                                        disabled={isSendingEmail === item.id}
                                        className="p-2 text-slate-400 hover:text-amber-600 transition-colors disabled:opacity-50"
                                        title="Envoyer un rappel"
                                      >
                                        {isSendingEmail === item.id ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}
                                      </button>
                                    )}
                                    <button
                                      onClick={() => {
                                        setEditingLoan(item);
                                        setBorrowerName(item.borrower_name);
                                        setBorrowerEmail(item.borrower_email || '');
                                        setShowEditLoanModal(true);
                                      }}
                                      className="p-2 text-slate-400 hover:text-indigo-600 transition-colors"
                                      title="Modifier"
                                    >
                                      <Pencil size={14} />
                                    </button>
                                    <button
                                      onClick={() => {
                                        setDeleteTarget({ id: item.id, type: 'loan' });
                                        setShowDeleteConfirm(true);
                                      }}
                                      className="p-2 text-slate-400 hover:text-rose-600 transition-colors"
                                      title="Supprimer"
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </div>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {history.length === 0 && (
                      <div className="py-24 text-center">
                        <p className="italic text-[#5A5A40]">Aucun historique disponible</p>
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </main>

      {/* Floating Action Button for Quick Scan */}
      <motion.button
        whileHover={{ scale: 1.1, rotate: 90 }}
        whileTap={{ scale: 0.9 }}
        onClick={() => {
          setActiveTab('scanner');
          setMode('idle');
        }}
        className="fixed bottom-8 right-8 w-16 h-16 bg-[#5A5A40] text-white rounded-full shadow-2xl flex items-center justify-center z-50 lg:hidden"
      >
        <Scan size={28} />
      </motion.button>

      {/* Registration Modal */}
      <AnimatePresence>
        {showAddModal && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => reset()}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-xl rounded-[40px] shadow-2xl overflow-hidden"
            >
              <div className="p-8 md:p-12">
                <div className="flex justify-between items-start mb-8">
                  <div>
                    <h2 className="text-4xl font-light tracking-tight mb-2">Nouveau Livre</h2>
                    <p className="italic text-[#5A5A40] opacity-60">Enregistrez un nouvel ouvrage ou un achat.</p>
                  </div>
                  <button 
                    onClick={() => reset()}
                    className="p-2 hover:bg-[#F5F5F0] rounded-full transition-colors"
                  >
                    <X size={24} />
                  </button>
                </div>

                {message && (
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className={cn(
                      "mb-6 p-4 rounded-2xl flex items-center gap-3 text-sm",
                      message.type === 'success' ? "bg-emerald-50 text-emerald-700 border border-emerald-100" : "bg-red-50 text-red-700 border border-red-100"
                    )}
                  >
                    {message.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
                    <span className="flex-1">{message.text}</span>
                  </motion.div>
                )}

                <form onSubmit={handleAddBook} className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="md:col-span-2">
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Identifiant / Code-barres (ISBN)</label>
                      <div className="flex gap-2">
                        <input 
                          type="text" 
                          value={manualId} 
                          onChange={(e) => setManualId(e.target.value)}
                          required
                          placeholder="Ex: 9782070360024"
                          className="flex-1 bg-[#F5F5F0] border-none rounded-2xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all outline-none"
                        />
                        <button
                          type="button"
                          onClick={fetchBookByISBN}
                          disabled={isSearchingISBN}
                          className="bg-[#5A5A40] text-white px-6 rounded-2xl hover:bg-[#4A4A30] transition-colors disabled:opacity-50 flex items-center gap-2"
                        >
                          {isSearchingISBN ? <Loader2 size={18} className="animate-spin" /> : <Search size={18} />}
                          <span className="hidden md:inline">Chercher</span>
                        </button>
                      </div>
                      <p className="text-[10px] text-[#5A5A40] mt-2 opacity-60 italic">Entrez l'ISBN et cliquez sur "Chercher" pour remplir automatiquement les champs.</p>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Titre du Livre</label>
                      <input 
                        type="text" 
                        value={title} 
                        onChange={(e) => setTitle(e.target.value)}
                        required
                        placeholder="L'Étranger"
                        className="w-full bg-[#F5F5F0] border-none rounded-2xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Auteur</label>
                      <input 
                        type="text" 
                        value={author} 
                        onChange={(e) => setAuthor(e.target.value)}
                        required
                        placeholder="Albert Camus"
                        className="w-full bg-[#F5F5F0] border-none rounded-2xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Quantité (Achat)</label>
                      <input 
                        type="number" 
                        min="1"
                        value={copies} 
                        onChange={(e) => setCopies(parseInt(e.target.value))}
                        required
                        className="w-full bg-[#F5F5F0] border-none rounded-2xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all outline-none"
                      />
                    </div>
                  </div>

                  <div className="pt-4">
                    <button 
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full bg-[#5A5A40] text-white rounded-full py-5 text-lg font-medium hover:bg-[#4A4A30] transition-all shadow-xl shadow-[#5A5A40]/20 flex items-center justify-center gap-3 disabled:opacity-70 disabled:cursor-not-allowed"
                    >
                      {isSubmitting ? <Loader2 className="animate-spin" size={24} /> : <Plus size={24} />}
                      Enregistrer l'achat
                    </button>
                  </div>
                </form>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Loan Modal */}
      <AnimatePresence>
        {showLoanModal && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => reset()}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-xl rounded-[40px] shadow-2xl overflow-hidden"
            >
              <div className="p-8 md:p-12">
                <div className="flex justify-between items-start mb-8">
                  <div>
                    <h2 className="text-4xl font-light tracking-tight mb-2">Nouvel Emprunt</h2>
                    <p className="italic text-[#5A5A40] opacity-60">Enregistrez un emprunt manuellement.</p>
                  </div>
                  <button 
                    onClick={() => reset()}
                    className="p-2 hover:bg-[#F5F5F0] rounded-full transition-colors"
                  >
                    <X size={24} />
                  </button>
                </div>

                {message && (
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className={cn(
                      "mb-6 p-4 rounded-2xl flex items-center gap-3 text-sm",
                      message.type === 'success' ? "bg-emerald-50 text-emerald-700 border border-emerald-100" : "bg-red-50 text-red-700 border border-red-100"
                    )}
                  >
                    {message.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
                    <span className="flex-1">{message.text}</span>
                  </motion.div>
                )}

                <form onSubmit={handleLoan} className="space-y-6">
                  <div className="space-y-6">
                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Sélectionner le Livre</label>
                      <select 
                        value={selectedBookId} 
                        onChange={(e) => setSelectedBookId(e.target.value)}
                        required
                        className="w-full bg-[#F5F5F0] border-none rounded-2xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all outline-none appearance-none cursor-pointer"
                      >
                        <option value="">Choisir un livre...</option>
                        {books.filter(b => b.available_copies > 0).map(book => (
                          <option key={book.id} value={book.id}>
                            {book.title} ({book.author})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Nom de l'Emprunteur</label>
                      <input 
                        type="text" 
                        value={borrowerName} 
                        onChange={(e) => setBorrowerName(e.target.value)}
                        required
                        placeholder="Ex: Jean Dupont"
                        className="w-full bg-[#F5F5F0] border-none rounded-2xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Email de l'Emprunteur (Optionnel)</label>
                      <input 
                        type="email" 
                        value={borrowerEmail} 
                        onChange={(e) => setBorrowerEmail(e.target.value)}
                        placeholder="Ex: jean.dupont@email.com"
                        className="w-full bg-[#F5F5F0] border-none rounded-2xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Date de l'Emprunt</label>
                      <div className="relative">
                        <Calendar className="absolute left-4 top-1/2 -translate-y-1/2 text-[#5A5A40] opacity-40" size={20} />
                        <input 
                          type="date" 
                          value={loanDate} 
                          onChange={(e) => setLoanDate(e.target.value)}
                          required
                          className="w-full bg-[#F5F5F0] border-none rounded-2xl py-4 pl-12 pr-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all outline-none"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="pt-4">
                    <button 
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full bg-[#1A1A1A] text-white rounded-full py-5 text-lg font-medium hover:bg-black transition-all shadow-xl shadow-black/20 flex items-center justify-center gap-3 disabled:opacity-70 disabled:cursor-not-allowed"
                    >
                      {isSubmitting ? <Loader2 className="animate-spin" size={24} /> : <BookOpen size={24} />}
                      Valider l'emprunt
                    </button>
                  </div>
                </form>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Return Modal */}
      <AnimatePresence>
        {showReturnModal && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => reset()}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-xl rounded-[40px] shadow-2xl overflow-hidden"
            >
              <div className="p-8 md:p-12">
                <div className="flex justify-between items-start mb-8">
                  <div>
                    <h2 className="text-4xl font-light tracking-tight mb-2">Nouveau Retour</h2>
                    <p className="italic text-[#5A5A40] opacity-60">Enregistrez un retour manuellement.</p>
                  </div>
                  <button 
                    onClick={() => reset()}
                    className="p-2 hover:bg-[#F5F5F0] rounded-full transition-colors"
                  >
                    <X size={24} />
                  </button>
                </div>

                {message && (
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className={cn(
                      "mb-6 p-4 rounded-2xl flex items-center gap-3 text-sm",
                      message.type === 'success' ? "bg-emerald-50 text-emerald-700 border border-emerald-100" : "bg-red-50 text-red-700 border border-red-100"
                    )}
                  >
                    {message.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
                    <span className="flex-1">{message.text}</span>
                  </motion.div>
                )}

                <form onSubmit={handleReturn} className="space-y-6">
                  <div className="space-y-6">
                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Sélectionner l'Emprunt Actif</label>
                      <select 
                        value={selectedLoanId} 
                        onChange={(e) => setSelectedLoanId(e.target.value)}
                        required
                        className="w-full bg-[#F5F5F0] border-none rounded-2xl p-4 focus:ring-2 focus:ring-[#5A5A40]/20 transition-all outline-none appearance-none cursor-pointer"
                      >
                        <option value="">Choisir un emprunt...</option>
                        {activeLoans.map(loan => {
                          const isOverdue = differenceInDays(new Date(), new Date(loan.loan_date)) > 28;
                          return (
                            <option key={loan.id} value={loan.id} className={isOverdue ? "text-red-600" : ""}>
                              {loan.book_title} — {loan.borrower_name} ({format(new Date(loan.loan_date), 'dd/MM/yy')}) {isOverdue ? "[EN RETARD]" : ""}
                            </option>
                          );
                        })}
                      </select>
                      {activeLoans.length === 0 && (
                        <p className="text-xs text-[#5A5A40] mt-2 italic opacity-60">Aucun emprunt en cours actuellement.</p>
                      )}
                    </div>
                  </div>

                  <div className="pt-4">
                    <button 
                      type="submit"
                      disabled={isSubmitting || activeLoans.length === 0}
                      className="w-full bg-emerald-700 text-white rounded-full py-5 text-lg font-medium hover:bg-emerald-800 transition-all shadow-xl shadow-emerald-700/20 flex items-center justify-center gap-3 disabled:opacity-70 disabled:cursor-not-allowed"
                    >
                      {isSubmitting ? <Loader2 className="animate-spin" size={24} /> : <RotateCcw size={24} />}
                      Valider le retour
                    </button>
                  </div>
                </form>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Edit Book Modal */}
      <AnimatePresence>
        {showEditBookModal && editingBook && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => reset()}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-xl rounded-[40px] shadow-2xl overflow-hidden"
            >
              <div className="p-8 md:p-12">
                <div className="flex justify-between items-start mb-8">
                  <div>
                    <h2 className="text-4xl font-light tracking-tight mb-2">Modifier le Livre</h2>
                    <p className="italic text-[#5A5A40] opacity-60">Mettre à jour les informations de l'ouvrage.</p>
                  </div>
                  <button 
                    onClick={() => reset()}
                    className="p-2 hover:bg-[#F5F5F0] rounded-full transition-colors"
                  >
                    <X size={24} />
                  </button>
                </div>

                {message && (
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className={cn(
                      "mb-6 p-4 rounded-2xl flex items-center gap-3 text-sm",
                      message.type === 'success' ? "bg-emerald-50 text-emerald-700 border border-emerald-100" : "bg-red-50 text-red-700 border border-red-100"
                    )}
                  >
                    {message.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
                    <span className="flex-1">{message.text}</span>
                  </motion.div>
                )}

                <form onSubmit={handleEditBook} className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="md:col-span-2">
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Titre de l'ouvrage</label>
                      <input 
                        type="text" 
                        value={title} 
                        onChange={(e) => setTitle(e.target.value)}
                        required
                        className="w-full bg-[#F5F5F0] border-none rounded-2xl px-6 py-4 focus:ring-2 focus:ring-[#5A5A40] transition-all"
                        placeholder="Ex: Le Petit Prince"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Auteur</label>
                      <input 
                        type="text" 
                        value={author} 
                        onChange={(e) => setAuthor(e.target.value)}
                        required
                        className="w-full bg-[#F5F5F0] border-none rounded-2xl px-6 py-4 focus:ring-2 focus:ring-[#5A5A40] transition-all"
                        placeholder="Ex: Antoine de Saint-Exupéry"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Nombre d'exemplaires</label>
                      <input 
                        type="number" 
                        value={copies} 
                        onChange={(e) => setCopies(parseInt(e.target.value))}
                        required
                        min="1"
                        className="w-full bg-[#F5F5F0] border-none rounded-2xl px-6 py-4 focus:ring-2 focus:ring-[#5A5A40] transition-all"
                      />
                    </div>
                  </div>

                  <div className="pt-6">
                    <button 
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full bg-[#5A5A40] text-white rounded-full py-5 font-medium hover:bg-[#4A4A30] transition-all shadow-xl shadow-[#5A5A40]/20 flex items-center justify-center gap-3 disabled:opacity-50"
                    >
                      {isSubmitting ? <Loader2 className="animate-spin" size={24} /> : <Plus size={24} />}
                      Mettre à jour le livre
                    </button>
                  </div>
                </form>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Edit Loan Modal */}
      <AnimatePresence>
        {showEditLoanModal && editingLoan && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => reset()}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-xl rounded-[40px] shadow-2xl overflow-hidden"
            >
              <div className="p-8 md:p-12">
                <div className="flex justify-between items-start mb-8">
                  <div>
                    <h2 className="text-4xl font-light tracking-tight mb-2">Modifier l'Emprunt</h2>
                    <p className="italic text-[#5A5A40] opacity-60">Corriger les informations de la transaction.</p>
                  </div>
                  <button 
                    onClick={() => reset()}
                    className="p-2 hover:bg-[#F5F5F0] rounded-full transition-colors"
                  >
                    <X size={24} />
                  </button>
                </div>

                {message && (
                  <motion.div 
                    initial={{ opacity: 0, scale: 0.95 }}
                    animate={{ opacity: 1, scale: 1 }}
                    className={cn(
                      "mb-6 p-4 rounded-2xl flex items-center gap-3 text-sm",
                      message.type === 'success' ? "bg-emerald-50 text-emerald-700 border border-emerald-100" : "bg-red-50 text-red-700 border border-red-100"
                    )}
                  >
                    {message.type === 'success' ? <CheckCircle2 size={18} /> : <AlertCircle size={18} />}
                    <span className="flex-1">{message.text}</span>
                  </motion.div>
                )}

                <form onSubmit={handleEditLoan} className="space-y-6">
                  <div>
                    <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Nom de l'emprunteur</label>
                    <input 
                      type="text" 
                      value={borrowerName} 
                      onChange={(e) => setBorrowerName(e.target.value)}
                      required
                      className="w-full bg-[#F5F5F0] border-none rounded-2xl px-6 py-4 focus:ring-2 focus:ring-[#5A5A40] transition-all"
                      placeholder="Ex: Jean Dupont"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] uppercase tracking-widest text-[#5A5A40] font-bold mb-2">Email de l'emprunteur (Optionnel)</label>
                    <input 
                      type="email" 
                      value={borrowerEmail} 
                      onChange={(e) => setBorrowerEmail(e.target.value)}
                      className="w-full bg-[#F5F5F0] border-none rounded-2xl px-6 py-4 focus:ring-2 focus:ring-[#5A5A40] transition-all"
                      placeholder="Ex: jean.dupont@email.com"
                    />
                  </div>

                  <div className="pt-6">
                    <button 
                      type="submit"
                      disabled={isSubmitting}
                      className="w-full bg-[#5A5A40] text-white rounded-full py-5 font-medium hover:bg-[#4A4A30] transition-all shadow-xl shadow-[#5A5A40]/20 flex items-center justify-center gap-3 disabled:opacity-50"
                    >
                      {isSubmitting ? <Loader2 className="animate-spin" size={24} /> : <Plus size={24} />}
                      Mettre à jour l'enregistrement
                    </button>
                  </div>
                </form>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Delete Confirmation Modal */}
      <AnimatePresence>
        {showDeleteConfirm && deleteTarget && (
          <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => reset()}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-sm rounded-[40px] shadow-2xl overflow-hidden"
            >
              <div className="p-8 text-center">
                <div className="w-16 h-16 bg-rose-50 rounded-2xl flex items-center justify-center text-rose-600 mx-auto mb-6">
                  <Trash2 size={32} />
                </div>
                <h2 className="text-2xl font-light mb-2">Confirmation</h2>
                <p className="text-[#5A5A40] opacity-60 mb-8 italic text-sm">
                  Êtes-vous sûr de vouloir supprimer définitivement cet élément ? Cette action est irréversible.
                </p>
                <div className="flex flex-col gap-3">
                  <button
                    onClick={() => {
                      if (deleteTarget.type === 'book') {
                        handleDeleteBook(deleteTarget.id);
                      } else {
                        handleDeleteLoan(deleteTarget.id);
                      }
                      setShowDeleteConfirm(false);
                      setDeleteTarget(null);
                    }}
                    className="w-full bg-rose-600 text-white rounded-full py-4 font-medium hover:bg-rose-700 transition-all shadow-lg shadow-rose-600/20"
                  >
                    Supprimer définitivement
                  </button>
                  <button
                    onClick={() => reset()}
                    className="w-full bg-[#F5F5F0] text-[#5A5A40] rounded-full py-4 font-medium hover:bg-[#E5E5E0] transition-all"
                  >
                    Annuler
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* QR Code Modal */}
      <AnimatePresence>
        {showQRModal && selectedQRBook && (
          <div className="fixed inset-0 z-[60] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowQRModal(false)}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.9, y: 20 }}
              className="relative bg-white w-full max-w-sm rounded-[40px] shadow-2xl overflow-hidden"
            >
              <div className="p-8 text-center">
                <div className="flex justify-between items-start mb-6">
                  <div className="text-left">
                    <h2 className="text-2xl font-light tracking-tight">Code QR du Livre</h2>
                    <p className="text-xs text-[#5A5A40] opacity-60">Étiquette d'inventaire</p>
                  </div>
                  <button 
                    onClick={() => setShowQRModal(false)}
                    className="p-2 hover:bg-[#F5F5F0] rounded-full transition-colors"
                  >
                    <X size={20} />
                  </button>
                </div>

                <div className="bg-[#F5F5F0] p-8 rounded-[32px] mb-6 flex flex-col items-center justify-center border border-black/5">
                  <div id="qr-code-to-print" className="bg-white p-4 rounded-2xl shadow-sm">
                    <QRCodeCanvas 
                      value={selectedQRBook.id} 
                      size={180}
                      level="H"
                      includeMargin={true}
                    />
                  </div>
                  <div className="mt-6 text-center">
                    <p className="font-medium text-lg">{selectedQRBook.title}</p>
                    <p className="text-xs text-[#5A5A40] opacity-60">{selectedQRBook.author}</p>
                    <p className="mt-2 font-mono text-[10px] text-[#5A5A40] opacity-40">{selectedQRBook.id}</p>
                  </div>
                </div>

                <button 
                  onClick={() => {
                    const canvas = document.querySelector('#qr-code-to-print canvas') as HTMLCanvasElement;
                    if (canvas) {
                      const win = window.open('', '_blank');
                      if (win) {
                        win.document.write(`
                          <html>
                            <head>
                              <title>Imprimer QR Code - ${selectedQRBook.title}</title>
                              <style>
                                body { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100vh; font-family: sans-serif; }
                                .label { border: 1px solid #eee; padding: 20px; border-radius: 10px; text-align: center; }
                                h1 { margin: 10px 0 5px; font-size: 18px; }
                                p { margin: 0; font-size: 12px; color: #666; }
                                .id { margin-top: 10px; font-family: monospace; font-size: 10px; color: #999; }
                              </style>
                            </head>
                            <body>
                              <div class="label">
                                <img src="${canvas.toDataURL()}" width="200" height="200" />
                                <h1>${selectedQRBook.title}</h1>
                                <p>${selectedQRBook.author}</p>
                                <div class="id">${selectedQRBook.id}</div>
                              </div>
                              <script>
                                window.onload = () => {
                                  window.print();
                                  window.close();
                                };
                              </script>
                            </body>
                          </html>
                        `);
                        win.document.close();
                      }
                    }
                  }}
                  className="w-full bg-[#5A5A40] text-white rounded-full py-4 font-medium hover:bg-[#4A4A30] transition-all shadow-lg shadow-[#5A5A40]/20 flex items-center justify-center gap-2"
                >
                  <RotateCcw size={18} className="rotate-90" />
                  Imprimer l'étiquette
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
