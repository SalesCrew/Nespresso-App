"use client"

import { useState, useRef, useEffect, useCallback } from "react"
import { useRouter } from "next/navigation"
import { prepareEinsatzPhoto } from "@/lib/einsatz/preparePhoto"
import { ASSIGNMENT_LOCATION_TRACKING_ENABLED } from "@/lib/location/config"
import {
  BrowserLocationError,
  requestCurrentAssignmentLocation,
} from "@/lib/location/browserGeolocation"
import { createSupabaseBrowserClient } from "@/lib/supabase/client"
import {
  Calendar,
  CheckCircle2,
  Loader2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  FileText,
  Info,
  MessageSquare,
  Package,
  Play,
  Plus,
  Send,
  X,
  ArrowLeft,
  ArrowRight,
  MapPin,
  PlayCircle,
  PauseCircle,
  StopCircle,
  Check,
  CheckCircle,
  AlertTriangle,
  ClipboardList,
  Video,
  Briefcase,
  Stethoscope,
  Upload,
  Camera,
  Image,
  Thermometer,
  MoreHorizontal,
  AlertCircle,
  SlidersHorizontal,
  ShoppingCart,
  Minus,
  Box,
  Truck,
  RotateCcw,
  GraduationCap,
  UserCheck,
  Store,
  Separator as LucideSeparator
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Separator } from "@/components/ui/separator"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import HistoricalCheckoutDialog from "@/components/assignment/HistoricalCheckoutDialog"
import { isUnfinishedVisit, nextRequiredPhotoStep, visitWallClockNow } from "@/lib/einsatz/visitWorkflow"
import {
  DECLINE_REASON_MAX_LENGTH,
  buildInviteResponses,
  groupUnselectedByMarket,
  missingReasonKeys,
  type DeclinedMarketGroup,
} from "@/lib/einsatz/inviteDeclineReasons"

// Mock data for today's assignment
const getFutureDate = (days: number): Date => {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date;
};

// Removed temp data: assignment selection mock now empty (real invites only)
const assignmentSelectionMock: any[] = [];

// No mock data - only real assignments from API
const replacementAssignmentsMock: any[] = [];

type VisitPhotos = { [key: string]: string | null; foto_maschine: string | null; foto_kapsellade: string | null; foto_pos_gesamt: string | null; foto_extra: string | null };
type CheckoutTarget = { assignment: any; photos: VisitPhotos; historical: boolean; endTime?: string; reason?: string; minutesEarly?: number };

export default function EinsatzPage() {
  const router = useRouter();
  const currentVisitRef = useRef<any>(null);
  const selectedVisitRef = useRef<string | null>(typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('visit'));
  const loadVersionRef = useRef(0);
  const operationRef = useRef(false);
  const checkoutTargetRef = useRef<CheckoutTarget | null>(null);
  const [unfinishedVisits, setUnfinishedVisits] = useState<any[]>([]);
  const [scheduledVisit, setScheduledVisit] = useState<any>(null);
  const [visitLoadError, setVisitLoadError] = useState('');
  const [showHistoricalCheckout, setShowHistoricalCheckout] = useState(false);
  const [completedVisit, setCompletedVisit] = useState<any>(null);
  const syncVisitUrl = (id: string | null) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('visit', id); else url.searchParams.delete('visit');
    window.history.replaceState(null, '', url);
  };
  const [showMapsModal, setShowMapsModal] = useState(false);
  const [selectedAddress, setSelectedAddress] = useState("");
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [selectedProposal, setSelectedProposal] = useState<any | null>(null);

  const [einsatzStatus, setEinsatzStatus] = useState<"idle" | "started" | "completed">("idle");
  const [remainingTime, setRemainingTime] = useState(0); // in seconds

  const [isSwiped, setIsSwiped] = useState(false); // New state for swipe toggle
  
  // Swipe gesture state
  const [swipePosition, setSwipePosition] = useState(0);
  const [isSwipeAnimating, setIsSwipeAnimating] = useState(false);
  const [swipeStartX, setSwipeStartX] = useState(0);
  const swipeContainerRef = useRef<HTMLDivElement>(null);
  const swipeButtonRef = useRef<HTMLDivElement>(null);


  // Early start functionality
  const [showEarlyStartModal, setShowEarlyStartModal] = useState(false);
  const [earlyStartReason, setEarlyStartReason] = useState("");
  const [minutesEarly, setMinutesEarly] = useState(0);
  const [isStartingEinsatz, setIsStartingEinsatz] = useState(false);
  const [locationGate, setLocationGate] = useState<{ code: string; message: string } | null>(null);

  // Active einsatz functionality
  const [abweichendePauseSubmitted, setAbweichendePauseSubmitted] = useState(false);
  const [showEarlyEndModal, setShowEarlyEndModal] = useState(false);
  const [earlyEndReason, setEarlyEndReason] = useState("");
  const [minutesEarlyEnd, setMinutesEarlyEnd] = useState(0);

  // For buddy tags
  const [buddyTags, setBuddyTags] = useState<any[]>([]);
  const [selectedBuddyTagId, setSelectedBuddyTagId] = useState<string | null>(null);
  const [showBuddyTagConfirmation, setShowBuddyTagConfirmation] = useState(false);
  
  // Notes popup state
  const [showNotesPopup, setShowNotesPopup] = useState(false);
  const [currentAssignmentNote, setCurrentAssignmentNote] = useState<string>('');

  // Helper: parse an ISO timestamp string as LOCAL time (ignore timezone offsets)
  // This avoids mismatches where DB stores UTC and UI should show Europe/Vienna local time
  const parseLocalFromISO = (iso: string): Date => {
    try {
      const year = Number(iso.slice(0, 4));
      const month = Number(iso.slice(5, 7)) - 1; // 0-based
      const day = Number(iso.slice(8, 10));
      const hour = Number(iso.slice(11, 13));
      const minute = Number(iso.slice(14, 16));
      const second = Number(iso.slice(17, 19)) || 0;
      return new Date(year, month, day, hour, minute, second);
    } catch {
      // Fallback to native parsing if unexpected format
      return new Date(iso);
    }
  };
  const [currentNoteAssignmentId, setCurrentNoteAssignmentId] = useState<string | null>(null);
  const [hasCheckedAutoOpenNote, setHasCheckedAutoOpenNote] = useState(false);

  // Load promotor note for current assignment
  const loadPromotorNote = async (assignmentId: string) => {
    try {
      const response = await fetch(`/api/assignments/promotor-notes?assignment_id=${assignmentId}`);
      if (response.ok) {
        const data = await response.json();
        if (currentVisitRef.current?.id !== assignmentId) return;
        if (data.note) {
          setCurrentAssignmentNote(data.note.note);
          setCurrentNoteAssignmentId(assignmentId);
        } else {
          setCurrentAssignmentNote('');
          setCurrentNoteAssignmentId(null);
        }
      }
    } catch (error) {
      console.error('Error loading promotor note:', error);
      if (currentVisitRef.current?.id !== assignmentId) return;
      setCurrentAssignmentNote('');
      setCurrentNoteAssignmentId(null);
    }
  };

  // Check for unread notes on today's assignments and auto-open
  const checkAndAutoOpenUnreadNote = async () => {
    if (hasCheckedAutoOpenNote) return; // Only check once per session
    
    try {
      const today = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
      const response = await fetch(`/api/promotors/assignments/notes/unread?date=${today}`);
      
      if (response.ok) {
        const data = await response.json();
        const unreadNotes = data.unreadNotes || [];
        
        if (unreadNotes.length > 0) {
          // Auto-open the first unread note
          const firstNote = unreadNotes[0];
          setCurrentAssignmentNote(firstNote.note);
          setCurrentNoteAssignmentId(firstNote.assignment_id);
          setShowNotesPopup(true);
        }
      }
      
      setHasCheckedAutoOpenNote(true);
    } catch (error) {
      console.error('Error checking unread notes:', error);
      setHasCheckedAutoOpenNote(true);
    }
  };

  // Mark note as read when closing
  const handleCloseNotePopup = async () => {
    setShowNotesPopup(false);
    
    if (currentNoteAssignmentId) {
      try {
        await fetch(`/api/assignments/promotor-notes/mark-read`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assignment_id: currentNoteAssignmentId })
        });
      } catch (error) {
        console.error('Error marking note as read:', error);
      }
    }
  };

  // Photo upload states
  const [showPhotoUploadModal, setShowPhotoUploadModal] = useState(false);
  const [photoUploadStep, setPhotoUploadStep] = useState<1 | 2 | 3 | 4>(1);
  const [uploadedPhotos, setUploadedPhotos] = useState<VisitPhotos>({
    foto_maschine: null,
    foto_kapsellade: null,
    foto_pos_gesamt: null,
    foto_extra: null
  });
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [isCompletingEinsatz, setIsCompletingEinsatz] = useState(false);

  // NEW: Simplified process state management
  const [processState, setProcessState] = useState<{
    stage: 'loading' | 'idle' | 'select_assignment' | 'waiting' | 'declined' | 'accepted' | 'partially_accepted';
    invitedAssignments: any[];
    waitingAssignments: any[];
    acceptedAssignments: any[];
    rejectedAssignments: any[];
    replacementAssignments: any[];
    selectedIds: string[];
  }>({
    stage: 'loading',
    invitedAssignments: [],
    waitingAssignments: [],
    acceptedAssignments: [],
    rejectedAssignments: [],
    replacementAssignments: [],
    selectedIds: []
  });

  // Required reasons for invitations the promotor does not take (one per market)
  const [declineDraft, setDeclineDraft] = useState<{ groups: DeclinedMarketGroup[]; selectedIds: string[] } | null>(null);
  const [declineReasons, setDeclineReasons] = useState<Record<string, string>>({});
  const [isSubmittingInvites, setIsSubmittingInvites] = useState(false);
  const [inviteSubmitError, setInviteSubmitError] = useState<string | null>(null);

  // Keep old state variables temporarily for compatibility
  const [assignments, setAssignments] = useState<any[]>([]);
  const [selectedAssignmentIds, setSelectedAssignmentIds] = useState<number[]>([]);
  const [isAssignmentCollapsed, setIsAssignmentCollapsed] = useState(false);
  
  // Stub variables to fix build errors (old flow - not used)
  const showReplacementAssignments = false;
  const setShowReplacementAssignments = () => {};
  const setShowAssignmentConfirmation = () => {};
  const setCurrentProcess = () => {};
  const selectedReplacementIds: any[] = [];
  const setSelectedReplacementIds = () => {};
  const setReplacementStatuses = () => {};
  const setProcessCompleted = () => {};
  const selectedAssignment = null;
  const [assignmentStatuses, setAssignmentStatuses] = useState<{[key: string]: 'pending' | 'confirmed' | 'declined'}>({});
  const [hasAvailableAssignments, setHasAvailableAssignments] = useState(false);
  const [replacementAssignments, setReplacementAssignments] = useState<any[]>([]);
  
  // State for next upcoming assignment
  const [nextAssignment, setNextAssignment] = useState<any | null>(null);
  const [nextAssignmentLoading, setNextAssignmentLoading] = useState<boolean>(false);
  
  // State for tracking data (for persistent status)
  const [trackingData, setTrackingData] = useState<any | null>(null);
  // Markt modal state
  const [showMarketPopup, setShowMarketPopup] = useState(false);
  const [marketLoading, setMarketLoading] = useState(false);
  const [marketData, setMarketData] = useState<any | null>(null);
  
  // Load process state from API
  const loadBuddyTags = async () => {
  try {
    const res = await fetch('/api/assignments/buddy-tags', { 
      cache: 'no-store',
      credentials: 'include' 
    });
    
    if (res.ok) {
      const data = await res.json();
      const tags = data.buddy_tags || [];
      setBuddyTags(tags);
    } else {
      console.error('Failed to load buddy tags:', res.status);
      setBuddyTags([]);
    }
  } catch (error) {
    console.error('Error loading buddy tags:', error);
    setBuddyTags([]);
  }
};

const loadProcessState = async () => {
    try {
      const res = await fetch('/api/assignments/invites/process-state', {
        cache: 'no-store',
        credentials: 'include'
      });
      
      if (!res.ok) {
        console.error('Failed to load process state:', res.status, res.statusText);
        // Try to get error details
        const text = await res.text();
        console.error('Error response:', text);
        throw new Error('Process state API failed'); // Throw to trigger fallback
      }
      
      const data = await res.json();
      
      setProcessState({
        stage: data.stage || 'idle',
        invitedAssignments: data.invitedAssignments || [],
        waitingAssignments: data.waitingAssignments || [],
        acceptedAssignments: data.acceptedAssignments || [],
        rejectedAssignments: data.rejectedAssignments || [],
        replacementAssignments: data.replacementAssignments || [],
        selectedIds: []
      });
      
      // Don't update old compatibility state - we're using the new UI only
    } catch (error) {
      console.error('Error loading process state:', error);
      
      // Fallback: Try to load invitations using the existing API
      try {
        const res = await fetch('/api/assignments/invites', { // Remove status filter to get all invites
          cache: 'no-store', 
          credentials: 'include' 
        });
        
        if (res.ok) {
          const data = await res.json();
          const invites = Array.isArray(data?.invites) ? data.invites : [];
          
          if (invites.length > 0) {
            // Map function for consistent formatting
            const mapInvite = (i: any) => {
              const a = i.assignment || {};
              const start = a.start_ts ? new Date(a.start_ts) : null;
              const end = a.end_ts ? new Date(a.end_ts) : null;
              return {
                id: a.id,
                date: start ? start.toLocaleDateString('de-DE', { 
                  weekday: 'short', 
                  day: '2-digit', 
                  month: '2-digit', 
                  year: 'numeric' 
                }) : 'Datum',
                time: (start && end)
                  ? `${String(start.getUTCHours()).padStart(2, '0')}:${String(start.getUTCMinutes()).padStart(2, '0')}-${String(end.getUTCHours()).padStart(2, '0')}:${String(end.getUTCMinutes()).padStart(2, '0')}`
                  : 'Zeit',
                location: a.location_text || '',
                status: i.status
              };
            };
            
            // NEW KEYWORD-BASED LOGIC
            // Filter out dismissed statuses (verstanden, rejected_handled) and withdrawn
            const activeInvites = invites.filter((i: any) => 
              i.status !== 'verstanden' && 
              i.status !== 'rejected_handled' && 
              i.status !== 'withdrawn'
            );
            
            // Simple categorization by status only (no replacement logic)
            const invitedInvites = activeInvites.filter((i: any) => i.status === 'invited');
            const appliedInvites = activeInvites.filter((i: any) => i.status === 'applied');
            const acceptedInvites = activeInvites.filter((i: any) => i.status === 'accepted');
            const rejectedInvites = activeInvites.filter((i: any) => i.status === 'rejected');
            
            // For Ersatztermin UI: invited assignments when there are also rejected/accepted
            const hasRejected = rejectedInvites.length > 0;
            const hasAccepted = acceptedInvites.length > 0;
            const ersatzterminInvites = (hasRejected || hasAccepted) ? invitedInvites : [];
            
            
            
            const mappedInvited = invitedInvites.map(mapInvite).filter((x: any) => x.id);
            const mappedWaiting = appliedInvites.map(mapInvite).filter((x: any) => x.id);
            const mappedAccepted = acceptedInvites.map(mapInvite).filter((x: any) => x.id);
            const mappedRejected = rejectedInvites.map(mapInvite).filter((x: any) => x.id);
            const mappedErsatztermin = ersatzterminInvites.map(mapInvite).filter((x: any) => x.id);
            
            // NEW KEYWORD-BASED STAGE DETERMINATION
            let stage: string = 'idle';
            
            // Check what keywords we have
            const hasInvited = mappedInvited.length > 0;
            const hasApplied = mappedWaiting.length > 0;
            const hasAcceptedKeyword = mappedAccepted.length > 0;
            const hasRejectedKeyword = mappedRejected.length > 0;
            
            // Determine stage based on keyword combinations
            if (hasRejectedKeyword || (hasAcceptedKeyword && hasInvited)) {
              // Any rejected OR (accepted + invited) → Ersatztermin UI
              stage = 'declined';
            } else if (hasAcceptedKeyword) {
              // Only accepted → Accepted UI
              stage = 'accepted';
            } else if (hasApplied) {
              // Applied → Waiting stage
              stage = 'waiting';
            } else if (hasInvited) {
              // Only invited → Selection UI
              stage = 'select_assignment';
            }
            
            
            setProcessState({
              stage: stage as any,
              invitedAssignments: stage === 'select_assignment' ? mappedInvited : [],
              waitingAssignments: mappedWaiting,
              acceptedAssignments: mappedAccepted,
              rejectedAssignments: mappedRejected,
              replacementAssignments: mappedErsatztermin,
              selectedIds: []
            });
            
            
            // Also clear old state to prevent old UI from showing
            setHasAvailableAssignments(false);
            setAssignments([]);
            return; // IMPORTANT: Return here to avoid setting to idle
          } else {
            // No invitations at all
            setProcessState(prev => ({ ...prev, stage: 'idle' }));
            return;
          }
        } else {
          setProcessState(prev => ({ ...prev, stage: 'idle' }));
        }
      } catch (fallbackError) {
        console.error('Fallback also failed:', fallbackError);
        setProcessState(prev => ({ ...prev, stage: 'idle' }));
      }
    }
  };
  
  const loadNextAssignment = async () => {
    if (checkoutTargetRef.current || operationRef.current) return;
    const version = ++loadVersionRef.current;
    const requested = selectedVisitRef.current;
    if (!currentVisitRef.current) setNextAssignmentLoading(true);
    try {
      const query = requested ? `?assignment_id=${encodeURIComponent(requested)}` : '';
      const response = await fetch(`/api/me/next-assignment${query}`, { cache: 'no-store', credentials: 'include' });
      if (response.status === 404 && requested) {
        selectedVisitRef.current = null; syncVisitUrl(null); return loadNextAssignment();
      }
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Die Einsätze konnten nicht geladen werden.');
      if (version !== loadVersionRef.current || requested !== selectedVisitRef.current || checkoutTargetRef.current || operationRef.current) return;
      const assignment = data.assignment || null;
      const tracking = data.tracking || null;
      const changed = currentVisitRef.current?.id !== assignment?.id;
      currentVisitRef.current = assignment;
      selectedVisitRef.current = assignment?.id || null;
      syncVisitUrl(selectedVisitRef.current);
      setNextAssignment(assignment);
      setTrackingData(tracking);
      setUploadedPhotos({ foto_maschine: tracking?.foto_maschine_url || null,
        foto_kapsellade: tracking?.foto_kapsellade_url || null, foto_pos_gesamt: tracking?.foto_pos_gesamt_url || null,
        foto_extra: tracking?.foto_extra_url || null });
      setEinsatzStatus(tracking?.actual_end_time ? 'completed' : isUnfinishedVisit(tracking) ? 'started' : 'idle');
      setIsSwiped(Boolean(tracking?.actual_start_time));
      setUnfinishedVisits(data.unfinished_assignments || []);
      setScheduledVisit(data.scheduled_assignment || null);
      setVisitLoadError('');
      if (changed) { setAbweichendePauseSubmitted(false); setCurrentAssignmentNote(''); }
      if (assignment) void loadPromotorNote(assignment.id);
    } catch (error) {
      if (version === loadVersionRef.current) setVisitLoadError(error instanceof Error ? error.message : 'Die Einsätze konnten nicht geladen werden.');
    } finally {
      if (version === loadVersionRef.current) setNextAssignmentLoading(false);
    }
  };

  const selectDisplayedVisit = (id: string) => {
    if (checkoutTargetRef.current || operationRef.current) return;
    selectedVisitRef.current = id;
    setNextAssignmentLoading(true);
    void loadNextAssignment();
  };

  useEffect(() => {
    loadProcessState();
    loadBuddyTags();
    loadNextAssignment();
    checkActiveSpecialStatus();
    
    // Check for unread notes after a short delay to ensure assignments are loaded
    setTimeout(() => {
      checkAndAutoOpenUnreadNote();
    }, 1000);
    
    // Refresh next assignment every 60s to reflect instant changes
    const iv = setInterval(loadNextAssignment, 60000);
    
    // Check special status every 30s to detect approval/changes
    const statusIv = setInterval(checkActiveSpecialStatus, 30000);
    
    return () => {
      clearInterval(iv);
      clearInterval(statusIv);
    };
  }, []);
  
  // Track processState changes
  useEffect(() => {
  }, [processState]);
  
  // Track nextAssignment changes
  useEffect(() => {
  }, [nextAssignment]);

  
  // Load process state from database on mount
  useEffect(() => {
    (async () => {
      try {
        // First load saved process state
        const processRes = await fetch('/api/assignments/process', {
          cache: 'no-store',
          credentials: 'include'
        });
        
        if (processRes.ok) {
          const { process } = await processRes.json();
          if (process && process.process_stage !== 'idle') {
            // Skip - process restoration is handled in loadProcessState now
            
            // Don't load old assignments if we have an active process
            
            // Restore UI state based on process stage
            if (process.process_stage !== 'idle') {
              // For waiting stage, we need to set the replacement IDs as selected
              if (process.process_stage === 'waiting' && process.replacement_assignment_ids.length > 0) {
                setSelectedAssignmentIds(process.replacement_assignment_ids.map((id: string) => parseInt(id)));
                const statuses: {[key: string]: 'pending' | 'confirmed' | 'declined'} = {};
                process.replacement_assignment_ids.forEach((id: string) => {
                  statuses[id] = 'pending';
                });
                setAssignmentStatuses(statuses);
              } else {
                // For other stages, use original IDs
                setSelectedAssignmentIds(process.original_assignment_ids.map((id: string) => parseInt(id)));
                const statuses: {[key: string]: 'pending' | 'confirmed' | 'declined'} = {};
                
                if (process.process_stage === 'confirmed') {
                  process.original_assignment_ids.forEach((id: string) => {
                    statuses[id] = 'confirmed';
                  });
                } else if (process.process_stage === 'declined') {
                  process.original_assignment_ids.forEach((id: string) => {
                    statuses[id] = 'declined';
                  });
                  setShowReplacementAssignments(true);
                } else {
                  process.original_assignment_ids.forEach((id: string) => {
                    statuses[id] = 'pending';
                  });
                }
                setAssignmentStatuses(statuses);
              }
              
              setIsAssignmentCollapsed(true);
              setHasAvailableAssignments(true);
              
              // For confirmed stage, show assignment confirmation
              if (process.process_stage === 'confirmed') {
                setShowAssignmentConfirmation(false); // This will show the green check UI
              }
              
              // Load assignment details for the IDs we have
              const allIds = [...process.original_assignment_ids, ...process.replacement_assignment_ids];
              if (allIds.length > 0) {
                // Fetch assignment details
                const assignmentRes = await fetch(`/api/assignments?ids=${allIds.join(',')}`, {
                  cache: 'no-store',
                  credentials: 'include'
                });
                
                if (assignmentRes.ok) {
                  const { assignments: assignmentData } = await assignmentRes.json();
                  if (assignmentData && assignmentData.length > 0) {
                    const mapped = assignmentData.map((a: any) => {
                      const start = a.start_ts ? new Date(a.start_ts) : null;
                      const end = a.end_ts ? new Date(a.end_ts) : null;
                      return {
                        id: a.id,
                        date: start ? start.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Datum',
                        time: (start && end)
                          ? `${String(start.getUTCHours()).padStart(2, '0')}:${String(start.getUTCMinutes()).padStart(2, '0')}-${String(end.getUTCHours()).padStart(2, '0')}:${String(end.getUTCMinutes()).padStart(2, '0')}`
                          : 'Zeit',
                        location: a.location_text || '',
                        description: a.description || ''
                      };
                    });
                    
                    // For waiting stage, put replacement assignments in replacementAssignments state
                    if (process.process_stage === 'waiting' && process.replacement_assignment_ids.length > 0) {
                      const replacementData = mapped.filter((a: any) => 
                        process.replacement_assignment_ids.includes(String(a.id))
                      );
                      setReplacementAssignments(replacementData);
                      
                      // Set original assignments too
                      const originalData = mapped.filter((a: any) => 
                        process.original_assignment_ids.includes(String(a.id))
                      );
                      setAssignments(originalData);
                    } else {
                      setAssignments(mapped);
                    }
                  }
                }
              }
            }
            
            return;
          }
        }
        // Load accepted assignments that haven't been acknowledged
        const res = await fetch('/api/assignments/invites/unacknowledged-accepted', { 
          cache: 'no-store', 
          credentials: 'include' 
        });
        
        let unacknowledgedAccepted: any[] = [];
        if (res.ok) {
          const data = await res.json();
          unacknowledgedAccepted = Array.isArray(data?.invites) ? data.invites : [];
          
          if (unacknowledgedAccepted.length > 0) {
            // Map accepted assignments
            const acceptedAssignments = unacknowledgedAccepted.map((i: any) => {
              const a = i.assignment || {};
              const start = a.start_ts ? new Date(a.start_ts) : null;
              const end = a.end_ts ? new Date(a.end_ts) : null;
              return {
                id: a.id,
                date: start ? start.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Datum',
                time: (start && end)
                  ? `${String(start.getUTCHours()).padStart(2, '0')}:${String(start.getUTCMinutes()).padStart(2, '0')}-${String(end.getUTCHours()).padStart(2, '0')}:${String(end.getUTCMinutes()).padStart(2, '0')}`
                  : 'Zeit',
                location: a.location_text || '',
                description: a.description || ''
              };
            }).filter((x: any) => x.id);
            
            // Set up state to show confirmation card
            const ids = acceptedAssignments.map((a: any) => a.id);
            const statuses: {[key: string]: 'pending' | 'confirmed' | 'declined'} = {};
            ids.forEach((id: number) => {
              statuses[String(id)] = 'confirmed';
            });
            
            
            setSelectedAssignmentIds(ids);
            setAssignmentStatuses(statuses);
            setIsAssignmentCollapsed(true);
            setHasAvailableAssignments(true); // Important: Show the card container
            
            // Set process to confirmed stage
            setCurrentProcess({
              originalIds: ids,
              replacementIds: [],
              stage: 'confirmed'
            });
            
            // Add to assignments if not already there
            setAssignments(prev => {
              const existingIds = new Set(prev.map(a => a.id));
              const newAssignments = acceptedAssignments.filter((a: any) => !existingIds.has(a.id));
              return [...prev, ...newAssignments];
            });
          }
        }

        // Only load rejected assignments if there are NO accepted assignments
        // This prevents old rejected assignments from interfering with new accepted ones
        if (unacknowledgedAccepted.length === 0) {
          const resRejected = await fetch('/api/assignments/invites/unacknowledged-rejected', { 
            cache: 'no-store', 
            credentials: 'include' 
          });
          
          if (resRejected.ok) {
            const dataRejected = await resRejected.json();
            const unacknowledgedRejected = Array.isArray(dataRejected?.invites) ? dataRejected.invites : [];
            
            if (unacknowledgedRejected.length > 0) {
            // Map rejected assignments
            const rejectedAssignments = unacknowledgedRejected.map((i: any) => {
              const a = i.assignment || {};
              const start = a.start_ts ? new Date(a.start_ts) : null;
              const end = a.end_ts ? new Date(a.end_ts) : null;
              return {
                id: a.id,
                date: start ? start.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' }) : 'Datum',
                time: (start && end)
                  ? `${String(start.getUTCHours()).padStart(2, '0')}:${String(start.getUTCMinutes()).padStart(2, '0')}-${String(end.getUTCHours()).padStart(2, '0')}:${String(end.getUTCMinutes()).padStart(2, '0')}`
                  : 'Zeit',
                location: a.location_text || '',
                description: a.description || ''
              };
            }).filter((x: any) => x.id);
            
            // Set state for rejected assignments
            const rejectedIds = rejectedAssignments.map((a: any) => a.id);
            const statuses: {[key: string]: 'pending' | 'confirmed' | 'declined'} = {};
            rejectedIds.forEach((id: number) => {
              statuses[String(id)] = 'declined';
            });
            
            
            setSelectedAssignmentIds(rejectedIds);
            setAssignmentStatuses(statuses);
            setIsAssignmentCollapsed(true);
            setHasAvailableAssignments(true);
            setShowReplacementAssignments(true); // Show replacement UI
            
            // Set process to declined stage with rejected IDs
            setCurrentProcess({
              originalIds: rejectedIds,
              replacementIds: [],
              stage: 'declined'
            });
            
            // Add to assignments if not already there
            setAssignments(prev => {
              const existingIds = new Set(prev.map(a => a.id));
              const newAssignments = rejectedAssignments.filter((a: any) => !existingIds.has(a.id));
              return [...prev, ...newAssignments];
            });
            
            // With keyword-based logic, Ersatztermin invites are any invited assignments
            // when there are also rejected assignments
            const resErsatztermin = await fetch('/api/assignments/invites?status=invited', { 
              cache: 'no-store', 
              credentials: 'include' 
            });
            
            if (resErsatztermin.ok) {
              const dataErsatztermin = await resErsatztermin.json();
              const ersatzterminInvites = Array.isArray(dataErsatztermin?.invites) ? dataErsatztermin.invites : [];
              
              // Map all invited assignments as potential Ersatztermin
              if (ersatzterminInvites.length > 0) {
                const mappedErsatztermin = ersatzterminInvites.map((i: any) => {
                  const a = i.assignment || {};
                  const start = a.start_ts ? new Date(a.start_ts) : null;
                  const end = a.end_ts ? new Date(a.end_ts) : null;
                  return {
                    id: a.id,
                    date: start ? start.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) : 'Datum',
                    time: (start && end)
                      ? `${String(start.getUTCHours()).padStart(2, '0')}:${String(start.getUTCMinutes()).padStart(2, '0')}-${String(end.getUTCHours()).padStart(2, '0')}:${String(end.getUTCMinutes()).padStart(2, '0')}`
                      : 'Zeit',
                    location: a.location_text || '',
                    description: a.description || ''
                  };
                }).filter((x: any) => x.id);
                
                // Set replacement assignments in state
                setReplacementAssignments(mappedErsatztermin);
              } else {
                // No Ersatztermin assignments - clear the state
                setReplacementAssignments([]);
              }
            }
          }
        }
        }
      } catch (error) {
        console.error('Error loading accepted/rejected assignments:', error);
      }
    })();
  }, []);
  
  // Check assignment status periodically
  useEffect(() => {
    // Only check status when in waiting stage
    if (processState.stage !== 'waiting') return;
    if (selectedAssignmentIds.length === 0) return;
    
    const checkAssignmentStatus = async () => {
      try {
        // Check status for each submitted assignment
        const statusChecks = await Promise.all(
          selectedAssignmentIds.map(async (id) => {
            const res = await fetch(`/api/assignments/${id}/invites/status`, {
              credentials: 'include'
            });
            if (res.ok) {
              const data = await res.json();
              return { id: String(id), status: data.status };
            }
            return { id: String(id), status: 'pending' };
          })
        );
        
        // Update statuses
        const newStatuses: {[key: string]: 'pending' | 'confirmed' | 'declined'} = {};
        statusChecks.forEach(({ id, status }) => {
          if (status === 'accepted') {
            newStatuses[id] = 'confirmed';
          } else if (status === 'rejected') {
            newStatuses[id] = 'declined';
          } else {
            newStatuses[id] = 'pending';
          }
        });
        
        setAssignmentStatuses(newStatuses);
        
        // Check if all are confirmed
        const allConfirmed = Object.values(newStatuses).every(status => status === 'confirmed');
        const hasDeclined = Object.values(newStatuses).some(status => status === 'declined');
        
        if (allConfirmed) {
          setCurrentProcess(prev => ({ ...prev, stage: 'confirmed' }));
        } else if (hasDeclined) {
          setShowReplacementAssignments(true);
          setCurrentProcess(prev => ({ ...prev, stage: 'declined' }));
        }
      } catch (error) {
        console.error('Error checking assignment status:', error);
      }
    };
    
    // Check immediately
    checkAssignmentStatus();
    
    // Check every 3 seconds
    const interval = setInterval(checkAssignmentStatus, 3000);
    
    return () => clearInterval(interval);
  }, [processState.stage, selectedAssignmentIds]);

  // For sickness and emergency reporting
  const [activeTab, setActiveTab] = useState<"krankheit" | "notfall">("krankheit");
  const [isWaitingForSickConfirmation, setIsWaitingForSickConfirmation] = useState(false);
  const [showDoctorNoteUpload, setShowDoctorNoteUpload] = useState(false);
  const [doctorNoteUploaded, setDoctorNoteUploaded] = useState(false);
  const [isWaitingForEmergencyConfirmation, setIsWaitingForEmergencyConfirmation] = useState(false);
  
  // Active special status
  const [activeSpecialStatus, setActiveSpecialStatus] = useState<any>(null);
  const [checkingSpecialStatus, setCheckingSpecialStatus] = useState(true);
  const [pendingSpecialStatusRequest, setPendingSpecialStatusRequest] = useState<any>(null);
  
  // Check for active special status and pending requests
  const checkActiveSpecialStatus = async () => {
    try {
      setCheckingSpecialStatus(true);
      
      // Check for active status
      const activeResponse = await fetch('/api/special-status/active', {
        credentials: 'include'
      });
      
      if (activeResponse.ok) {
        const { activeStatus } = await activeResponse.json();
        setActiveSpecialStatus(activeStatus);
        
        // If we have active status, no need to check pending
        if (activeStatus?.is_active) {
          setPendingSpecialStatusRequest(null);
          setIsWaitingForSickConfirmation(false);
          setIsWaitingForEmergencyConfirmation(false);
          return;
        }
      } else {
        setActiveSpecialStatus(null);
      }
      
      // Check for pending requests if no active status
      const pendingResponse = await fetch('/api/special-status/requests', {
        credentials: 'include'
      });
      
      if (pendingResponse.ok) {
        const { requests } = await pendingResponse.json();
        const myPendingRequest = requests?.find((r: any) => r.status === 'pending');
        setPendingSpecialStatusRequest(myPendingRequest);
        
        if (myPendingRequest) {
          if (myPendingRequest.request_type === 'krankenstand') {
            setIsWaitingForSickConfirmation(true);
            setIsWaitingForEmergencyConfirmation(false);
          } else if (myPendingRequest.request_type === 'notfall') {
            setIsWaitingForSickConfirmation(false);
            setIsWaitingForEmergencyConfirmation(true);
          }
        } else {
          setIsWaitingForSickConfirmation(false);
          setIsWaitingForEmergencyConfirmation(false);
        }
      } else {
        setPendingSpecialStatusRequest(null);
        setIsWaitingForSickConfirmation(false);
        setIsWaitingForEmergencyConfirmation(false);
      }
      
    } catch (error) {
      console.warn('Special status feature not available:', error);
      setActiveSpecialStatus(null);
      setPendingSpecialStatusRequest(null);
      setIsWaitingForSickConfirmation(false);
      setIsWaitingForEmergencyConfirmation(false);
    } finally {
      setCheckingSpecialStatus(false);
    }
  };
  
  // Create special status request
  const createSpecialStatusRequest = async (requestType: 'krankenstand' | 'notfall') => {
    try {
      const response = await fetch('/api/special-status/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ request_type: requestType })
      });
      
      if (response.ok) {
        // Re-check status to update UI
        await checkActiveSpecialStatus();
      } else {
        const error = await response.json();
        console.error('Failed to create special status request:', error);
        // Reset the waiting state on error
        if (requestType === 'krankenstand') {
          setIsWaitingForSickConfirmation(false);
        } else {
          setIsWaitingForEmergencyConfirmation(false);
        }
      }
    } catch (error) {
      console.error('Error creating special status request:', error);
      // Reset the waiting state on error
      if (requestType === 'krankenstand') {
        setIsWaitingForSickConfirmation(false);
      } else {
        setIsWaitingForEmergencyConfirmation(false);
      }
    }
  };
  
  // End active special status
  const endActiveSpecialStatus = async () => {
    const confirmed = window.confirm('Bist du dir sicher dass du ab heute wieder arbeiten kannst?');
    if (!confirmed) return;
    
    try {
      const response = await fetch('/api/special-status/active', {
        method: 'DELETE',
        credentials: 'include'
      });
      
      if (response.ok) {
        setActiveSpecialStatus(null);
        // Reload to refresh assignment status
        window.location.reload();
      }
    } catch (error) {
      console.error('Error ending special status:', error);
    }
  };

  // For equipment ordering
  const [showEquipmentCard, setShowEquipmentCard] = useState(false);
  const [selectedEquipment, setSelectedEquipment] = useState<any>(null);
  const [equipmentQuantity, setEquipmentQuantity] = useState(1);
  const [equipmentOrderStep, setEquipmentOrderStep] = useState<"list" | "confirm">("list");

  // For rotating calendar
  const [currentCalendarDate, setCurrentCalendarDate] = useState(new Date());
  const [selectedCalendarDate, setSelectedCalendarDate] = useState(new Date());
  const [animating, setAnimating] = useState(false);
  const [showMiniCalendar, setShowMiniCalendar] = useState(false);
  const [miniCalendarDisplayMonth, setMiniCalendarDisplayMonth] = useState(new Date());
  const miniCalendarButtonRef = useRef<HTMLButtonElement>(null);
  const miniCalendarPopupRef = useRef<HTMLDivElement>(null);
  const [hoveredMiniCalendarDate, setHoveredMiniCalendarDate] = useState<Date | null>(null);
  const [showLegendPopup, setShowLegendPopup] = useState(false);
  const legendIconRef = useRef<HTMLButtonElement>(null);
  const legendPopupRef = useRef<HTMLDivElement>(null);

  // Mock equipment data
  const equipmentItems = [
    { id: 1, name: "Samsung Smartphones", description: "Dummy-Geräte für Präsentation", image: "/placeholder-phone.jpg" },
    { id: 2, name: "Tablet Ständer", description: "Display-Ständer für Tablets", image: "/placeholder-stand.jpg" },
    { id: 3, name: "Werbeflyer", description: "Produktinformationen", image: "/placeholder-flyer.jpg" },
    { id: 4, name: "Netzteile", description: "Ladegeräte für Vorführung", image: "/placeholder-charger.jpg" },
    { id: 5, name: "Bluetooth Kopfhörer", description: "Demonstration Audio-Features", image: "/placeholder-headphones.jpg" },
    { id: 6, name: "Displayreiniger", description: "Reinigungsset für Geräte", image: "/placeholder-cleaner.jpg" },
  ];

  // Helper functions for calendar
  const getCalendarDays = () => {
    const days = [];
    const startDay = new Date(currentCalendarDate);
    startDay.setDate(currentCalendarDate.getDate() - 4);
    for (let i = 0; i < 9; i++) {
      const day = new Date(startDay);
      day.setDate(startDay.getDate() + i);
      days.push(day);
    }
    return days;
  };

  const navigateDays = (steps: number) => {
    if (animating || steps === 0) return;
    setAnimating(true);
    setTimeout(() => {
      const newCurrentDate = new Date(currentCalendarDate);
      newCurrentDate.setDate(currentCalendarDate.getDate() + steps);
      setCurrentCalendarDate(newCurrentDate);
      setSelectedCalendarDate(newCurrentDate);
      setTimeout(() => setAnimating(false), 400);
    }, 50);
  };

  const formatDateRange = (startDate: Date, endDate: Date): string => {
    const startMonth = startDate.toLocaleDateString('de-DE', { month: 'short' });
    const endMonth = endDate.toLocaleDateString('de-DE', { month: 'short' });
    const startDay = startDate.getDate();
    const endDay = endDate.getDate();
    if (startMonth === endMonth) {
      return `${startMonth}, ${String(startDay).padStart(2, '0')} - ${String(endDay).padStart(2, '0')}`;
    }
    return `${startMonth} ${String(startDay).padStart(2, '0')} - ${endMonth} ${String(endDay).padStart(2, '0')}`;
  };

  const getDaysInMonth = (date: Date) => {
    const year = date.getFullYear();
    const month = date.getMonth();
    const firstDayOfMonth = new Date(year, month, 1);
    const lastDayOfMonth = new Date(year, month + 1, 0);
    const daysInMonth = [];
    let startingDayOfWeek = firstDayOfMonth.getDay();
    startingDayOfWeek = startingDayOfWeek === 0 ? 6 : startingDayOfWeek - 1;
    for (let i = 0; i < startingDayOfWeek; i++) {
      daysInMonth.push(null);
    }
    for (let i = 1; i <= lastDayOfMonth.getDate(); i++) {
      daysInMonth.push(new Date(year, month, i));
    }
    return daysInMonth;
  };

  const navigateMiniCalendarMonth = (direction: number) => {
    setMiniCalendarDisplayMonth(prev => {
      const newMonth = new Date(prev);
      newMonth.setMonth(prev.getMonth() + direction);
      return newMonth;
    });
  };

  // Effect for mini calendar outside click
  useEffect(() => {
    const handleClickOutsideMiniCalendar = (event: MouseEvent) => {
      if (showMiniCalendar && miniCalendarButtonRef.current && !miniCalendarButtonRef.current.contains(event.target as Node) && miniCalendarPopupRef.current && !miniCalendarPopupRef.current.contains(event.target as Node)) {
        setShowMiniCalendar(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutsideMiniCalendar);
    return () => document.removeEventListener('mousedown', handleClickOutsideMiniCalendar);
  }, [showMiniCalendar]);

  // Effect for legend popup outside click
  useEffect(() => {
    const handleClickOutsideLegend = (event: MouseEvent) => {
      if (showLegendPopup && legendIconRef.current && !legendIconRef.current.contains(event.target as Node) && legendPopupRef.current && !legendPopupRef.current.contains(event.target as Node)) {
        setShowLegendPopup(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutsideLegend);
    return () => document.removeEventListener('mousedown', handleClickOutsideLegend);
  }, [showLegendPopup]);

  // Maps Modal Logic (copied from dashboard)
  const handleAddressClick = (address: string) => {
    setSelectedAddress(address);
    setShowMapsModal(true);
  };

  // Handle info icon click to show details modal
  const handleInfoClick = (e: React.MouseEvent, proposal: any) => {
    e.stopPropagation(); // Prevent triggering the parent card onClick
    setSelectedProposal(proposal);
    setShowDetailsModal(true);
  };

  const openInGoogleMaps = () => {
    if (!selectedAddress) return;
    const encodedAddress = encodeURIComponent(selectedAddress);
    window.open(`https://www.google.com/maps/search/?api=1&query=${encodedAddress}`, '_blank');
    setShowMapsModal(false);
  };

  const openInAppleMaps = () => {
    if (!selectedAddress) return;
    const encodedAddress = encodeURIComponent(selectedAddress);
    window.open(`maps://maps.apple.com/?q=${encodedAddress}`, '_blank');
    setShowMapsModal(false);
  };

  const handleEinsatzStart = (assignment: any) => {
    router.push(`/einsatz/${assignment.id}`);
  };

  useEffect(() => {
    if (einsatzStatus !== 'started' || !nextAssignment?.end_ts) return;
    const end = parseLocalFromISO(nextAssignment.end_ts).getTime();
    const tick = () => setRemainingTime(Math.max(0, Math.floor((end - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [einsatzStatus, nextAssignment?.id, nextAssignment?.end_ts]);

  useEffect(() => {
    if (einsatzStatus !== 'started' || !nextAssignment?.id) return;
    let cancelled = false;
    const assignmentId = nextAssignment.id;
    void (async () => {
      try {
        const response = await fetch(`/api/promotors/assignments/outside-break?id=${assignmentId}`, { cache: 'no-store' });
        const data = await response.json();
        if (!cancelled && data.items?.length > 0) setAbweichendePauseSubmitted(true);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [einsatzStatus, nextAssignment?.id]);

  // Reset swipe position when einsatzStatus changes or component unmounts
  useEffect(() => {
    if (einsatzStatus !== "idle" || isSwiped) {
      setSwipePosition(0);
      setIsSwipeAnimating(false);
    }
  }, [einsatzStatus, isSwiped]);

  const formatTime = (totalSeconds: number) => {
    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60; // Kept for potential future use, but prompt asked for HH:MM
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  };
  
  const handleStartEinsatz = async (): Promise<boolean> => {
    if (!displayedAssignment?.id || isStartingEinsatz) return false;
    operationRef.current = true;
    setIsStartingEinsatz(true);

    try {
      const currentLocation = ASSIGNMENT_LOCATION_TRACKING_ENABLED
        ? await requestCurrentAssignmentLocation()
        : undefined;
      // Get Austrian local time as ISO string WITHOUT timezone conversion
      const now = new Date();
      // Use sv-SE locale which gives YYYY-MM-DD HH:mm:ss format
      const austrianTimeString = now.toLocaleString('sv-SE', { 
        timeZone: 'Europe/Vienna',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      }).replace(' ', 'T') + '.000Z';  // Add T and fake Z to make it look like ISO but with Austrian time
      
      const updateData: Record<string, unknown> = {
        assignment_id: displayedAssignment.id,
        actual_start_time: austrianTimeString,
        status: 'gestartet',
        ...(currentLocation ? { location: currentLocation } : {}),
      };

      if (earlyStartReason.trim()) {
        updateData.early_start_reason = earlyStartReason.trim();
        updateData.minutes_early_start = minutesEarly;
      }

      const response = await fetch('/api/assignments/today', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updateData)
      });
      const responseData = await response.json().catch(() => ({}));

      if (!response.ok) {
        if (typeof responseData.code === 'string' && (
          responseData.code.startsWith('LOCATION_')
          || responseData.code.startsWith('MARKET_')
        )) {
          setLocationGate({
            code: responseData.code,
            message: responseData.error || 'Der Standort konnte nicht geprüft werden.',
          });
          setSwipePosition(0);
          setIsSwipeAnimating(false);
          setIsSwiped(false);
          return false;
        }
        throw new Error(responseData.error || 'Der Einsatz konnte nicht gestartet werden.');
      }

      setLocationGate(null);
      setEarlyStartReason("");
      setMinutesEarly(0);
      setEinsatzStatus("started");
      setIsSwiped(true);
      return true;
    } catch (error) {
      console.error('Error starting einsatz:', error);
      setSwipePosition(0);
      setIsSwipeAnimating(false);
      setIsSwiped(false);
      if (error instanceof BrowserLocationError) {
        setLocationGate({ code: error.code, message: error.message });
        return false;
      }
      alert(error instanceof Error ? error.message : 'Der Einsatz konnte nicht gestartet werden.');
      return false;
    } finally {
      operationRef.current = false;
      setIsStartingEinsatz(false);
      void loadNextAssignment();
    }
  };

  const handleSwipeStart = () => {
    if (!isSwiped && !isStartingEinsatz) {
      // Check if this is an early start (15+ minutes before actual assignment start time)
      const now = new Date();
      
      if (displayedAssignment?.start_ts) {
        // Extract time from ISO string and create today's date with Austrian timezone
        const startTimeString = displayedAssignment.start_ts.substring(11, 16); // e.g. "09:00"
        const [hours, minutes] = startTimeString.split(':').map(Number);
        
        // Create assignment start time for today in Austrian timezone
        const today = new Date();
        const assignmentStartTime = new Date(today.getFullYear(), today.getMonth(), today.getDate(), hours, minutes, 0);
        
        const timeDiffMinutes = (assignmentStartTime.getTime() - now.getTime()) / (1000 * 60);
        
        if (timeDiffMinutes >= 15) {
          // Early start - show modal for reason
          setMinutesEarly(Math.round(timeDiffMinutes));
          setShowEarlyStartModal(true);
        } else {
          // Normal start
          void handleStartEinsatz();
        }
      } else {
        // No assignment start time - just start normally
        void handleStartEinsatz();
      }
    }
  };

  // Touch and mouse handlers for swipe gesture
  const handleTouchStart = (e: React.TouchEvent) => {
    if (isSwiped || isStartingEinsatz) return;
    const touch = e.touches[0];
    setSwipeStartX(touch.clientX);
    setIsSwipeAnimating(false);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (isSwiped || isStartingEinsatz) return;
    
    const touch = e.touches[0];
    const currentX = touch.clientX;
    const deltaX = currentX - swipeStartX;
    
    // Get container width to calculate max swipe distance
    const containerWidth = swipeContainerRef.current?.offsetWidth || 0;
    const buttonWidth = 48; // 12 * 4px (w-12)
    const maxSwipe = containerWidth - buttonWidth - 8; // -8 for padding
    
    // Only allow positive swipe (left to right)
    const newPosition = Math.max(0, Math.min(deltaX, maxSwipe));
    setSwipePosition(newPosition);
  };

  const handleTouchEnd = () => {
    if (isSwiped || isStartingEinsatz) return;
    
    const containerWidth = swipeContainerRef.current?.offsetWidth || 0;
    const buttonWidth = 48;
    const maxSwipe = containerWidth - buttonWidth - 8;
    const threshold = maxSwipe * 0.8; // 80% of the way triggers the action
    
    if (swipePosition >= threshold) {
      // Swipe completed - trigger start
      setSwipePosition(maxSwipe);
      setIsSwipeAnimating(true);
      setTimeout(() => {
        handleSwipeStart();
      }, 300); // Match animation duration
    } else {
      // Swipe not completed - reset
      setIsSwipeAnimating(true);
      setSwipePosition(0);
      setTimeout(() => {
        setIsSwipeAnimating(false);
      }, 300);
    }
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    const isDesktopPointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    if (!isDesktopPointer || e.button !== 0 || isSwiped || isStartingEinsatz) return;

    e.preventDefault();
    const mouseStartX = e.clientX;
    let currentSwipePosition = 0;
    let didDrag = false;

    setIsSwipeAnimating(false);
    
    const handleMouseMove = (moveEvent: MouseEvent) => {
      if (isSwiped || isStartingEinsatz) return;
      
      const deltaX = moveEvent.clientX - mouseStartX;
      if (Math.abs(deltaX) > 4) didDrag = true;
      
      const containerWidth = swipeContainerRef.current?.offsetWidth || 0;
      const buttonWidth = 48;
      const maxSwipe = containerWidth - buttonWidth - 8;
      
      currentSwipePosition = Math.max(0, Math.min(deltaX, maxSwipe));
      setSwipePosition(currentSwipePosition);
    };
    
    const handleMouseUp = () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);

      if (isSwiped || isStartingEinsatz) return;

      if (!didDrag) {
        setSwipePosition(0);
        setIsSwipeAnimating(false);
        handleSwipeStart();
        return;
      }
      
      const containerWidth = swipeContainerRef.current?.offsetWidth || 0;
      const buttonWidth = 48;
      const maxSwipe = containerWidth - buttonWidth - 8;
      const threshold = maxSwipe * 0.8;
      
      if (currentSwipePosition >= threshold) {
        setSwipePosition(maxSwipe);
        setIsSwipeAnimating(true);
        setTimeout(() => {
          handleSwipeStart();
        }, 300);
      } else {
        setIsSwipeAnimating(true);
        setSwipePosition(0);
        setTimeout(() => {
          setIsSwipeAnimating(false);
        }, 300);
      }
    };
    
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  const handleEarlyStartSubmit = () => {
    if (earlyStartReason.trim()) {
      setShowEarlyStartModal(false);
      // Don't clear earlyStartReason here - let handleStartEinsatz use it and clear it after API success
      void handleStartEinsatz();
    }
  };

  const retryLocationCheck = () => {
    setLocationGate(null);
    void handleStartEinsatz();
  };

  const handleAbweichendePause = async () => {
    try {
      // Optimistic UI - keep submitted state for entire assignment session
      setAbweichendePauseSubmitted(true);

      if (!nextAssignment?.id) return;

      // Build a Europe/Vienna local timestamp and convert to ISO UTC
      const now = new Date();
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Vienna',
        hour12: false,
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      }).formatToParts(now);
      const get = (t: string) => parts.find(p => p.type === t)?.value || '00';
      const localIso = `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`;
      const viennaOffsetMinutes = -new Date().getTimezoneOffset() + (new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Vienna', timeZoneName: 'short' }).formatToParts(now).some(p => p.value.includes('CEST')) ? 120 : 60);
      const reportedAt = new Date(localIso).toISOString(); // store as UTC; display in Vienna when needed

      await fetch('/api/promotors/assignments/outside-break', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignmentId: nextAssignment.id, reportedAt })
      });
    } catch (e) {
      console.error('Error reporting outside break:', e);
    }
  };

  const captureCheckout = (): CheckoutTarget | null => {
    if (checkoutTargetRef.current) return checkoutTargetRef.current;
    const assignment = currentVisitRef.current;
    if (!assignment) return null;
    const target: CheckoutTarget = { assignment, photos: { ...uploadedPhotos }, historical: String(assignment.start_ts).slice(0, 10) < visitWallClockNow().slice(0, 10) };
    checkoutTargetRef.current = target;
    return target;
  };

  const cancelCheckout = () => {
    if (isUploadingPhoto || isCompletingEinsatz) return;
    checkoutTargetRef.current = null;
    setShowPhotoUploadModal(false); setShowEarlyEndModal(false); setShowHistoricalCheckout(false);
    setEarlyEndReason(''); setMinutesEarlyEnd(0);
    void loadNextAssignment();
  };

  const handleEarlyEnd = () => {
    const target = captureCheckout();
    if (!target) return;
    if (target.historical && !target.endTime) { setShowHistoricalCheckout(true); return; }
    const minutes = Math.floor((parseLocalFromISO(target.assignment.end_ts).getTime() - Date.now()) / 60000);
    if (minutes >= 15) { setMinutesEarlyEnd(minutes); setShowEarlyEndModal(true); }
    else void handleCompleteEinsatz();
  };

  const handleEarlyEndSubmit = async () => {
    if (!earlyEndReason.trim()) return;
    const target = captureCheckout();
    if (!target) return;
    target.reason = earlyEndReason.trim(); target.minutesEarly = minutesEarlyEnd;
    setShowEarlyEndModal(false);
    await handleCompleteEinsatz();
  };

  const getPhotoTypeTitle = (step: 1 | 2 | 3 | 4) => {
    switch (step) {
      case 1: return "Foto Maschine";
      case 2: return "Foto Kapsellade";
      case 3: return "Foto POS gesamt";
      case 4: return "Optionales Foto";
      default: return "";
    }
  };

  const handlePhotoUpload = async (file: File) => {
    const target = checkoutTargetRef.current;
    if (!target || isUploadingPhoto) return;
    const assignmentId = target.assignment.id;
    const uploadStep = photoUploadStep;
    setIsUploadingPhoto(true);
    try {
      const photoType = uploadStep === 1 ? 'foto_maschine' :
                       uploadStep === 2 ? 'foto_kapsellade' :
                       uploadStep === 3 ? 'foto_pos_gesamt' : 'foto_extra';

      const preparedPhoto = await prepareEinsatzPhoto(file);
      const prepareResponse = await fetch('/api/me/einsatz-photos/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignment_id: assignmentId,
          photo_type: photoType,
          content_type: preparedPhoto.type,
          file_size: preparedPhoto.size,
        }),
      });

      const preparedUpload = await prepareResponse.json().catch(() => ({}));
      if (
        !prepareResponse.ok
        || typeof preparedUpload.path !== 'string'
        || typeof preparedUpload.token !== 'string'
      ) {
        throw new Error(preparedUpload.error || 'Der Foto-Upload konnte nicht vorbereitet werden.');
      }

      const supabase = createSupabaseBrowserClient();
      const { error: uploadError } = await supabase.storage
        .from('einsatz-photos')
        .uploadToSignedUrl(preparedUpload.path, preparedUpload.token, preparedPhoto, {
          cacheControl: '3600',
          contentType: preparedPhoto.type,
          upsert: false,
        });

      if (uploadError) {
        console.error('Supabase Einsatz photo upload error:', uploadError);
        throw new Error('Das Foto konnte nicht hochgeladen werden. Bitte versuchen Sie es erneut.');
      }

      const confirmResponse = await fetch('/api/me/einsatz-photos/upload', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          assignment_id: assignmentId,
          photo_type: photoType,
          path: preparedUpload.path,
        }),
      });
      const data = await confirmResponse.json().catch(() => ({}));
      if (!confirmResponse.ok || typeof data.photo_url !== 'string') {
        throw new Error(data.error || 'Das Foto konnte nicht gespeichert werden.');
      }

      const nextPhotos = {
        ...target.photos,
        [photoType]: data.photo_url,
      };
      target.photos = nextPhotos;
      setUploadedPhotos(nextPhotos);

      if (uploadStep < 4) {
        setPhotoUploadStep(nextRequiredPhotoStep(nextPhotos));
      } else {
        await handleCompleteEinsatz(true, nextPhotos);
      }
    } catch (error) {
      console.error('Error uploading photo:', error);
      alert(error instanceof Error ? error.message : 'Fehler beim Hochladen des Fotos. Bitte versuchen Sie es erneut.');
    } finally {
      setIsUploadingPhoto(false);
    }
  };

  const handlePhotoInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (file) void handlePhotoUpload(file);
  };

  const handleCompleteEinsatz = async (_skipPhotoUpload = false, photos?: VisitPhotos): Promise<boolean> => {
    const target = captureCheckout();
    if (!target || operationRef.current || isCompletingEinsatz) return false;
    if (photos) target.photos = photos;
    if (target.historical && !target.endTime) { setShowHistoricalCheckout(true); return false; }
    const photoKeys = ['foto_maschine', 'foto_kapsellade', 'foto_pos_gesamt'];
    const missing = photoKeys.findIndex(key => !target.photos[key]);
    if (missing !== -1) { setPhotoUploadStep((missing + 1) as 1 | 2 | 3); setShowPhotoUploadModal(true); return false; }
    operationRef.current = true;
    setIsCompletingEinsatz(true);
    let completed = false;
    try {
      const response = await fetch('/api/assignments/today', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assignment_id: target.assignment.id, actual_end_time: target.endTime || visitWallClockNow(),
          status: 'beendet', historical_checkout: target.historical,
          ...(target.reason ? { early_end_reason: target.reason, minutes_early_end: target.minutesEarly } : {}) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (data.code === 'HISTORICAL_CHECKOUT_TIME_REQUIRED') {
          target.historical = true; setShowPhotoUploadModal(false); setShowHistoricalCheckout(true); return false;
        }
        if (data.code === 'REQUIRED_PHOTOS_MISSING') {
          for (const field of data.missing_photo_types || []) target.photos[field.replace(/_url$/, '')] = null;
          setUploadedPhotos({ ...target.photos } as typeof uploadedPhotos);
          const step = photoKeys.findIndex(key => !target.photos[key]);
          setPhotoUploadStep((step + 1) as 1 | 2 | 3); setShowPhotoUploadModal(true);
        }
        throw new Error(data.error || 'Der Einsatz konnte nicht beendet werden.');
      }
      completed = true;
      setCompletedVisit(target.assignment);
      setEinsatzStatus('completed');
      setShowPhotoUploadModal(false); setShowHistoricalCheckout(false); setShowEarlyEndModal(false);
      setEarlyEndReason(''); setMinutesEarlyEnd(0);
      checkoutTargetRef.current = null;
      selectedVisitRef.current = null; syncVisitUrl(null);
      return true;
    } catch (error) {
      alert(error instanceof Error ? error.message : 'Der Einsatz konnte nicht beendet werden. Bitte erneut versuchen.');
      return false;
    } finally {
      operationRef.current = false;
      setIsCompletingEinsatz(false);
      if (completed) void loadNextAssignment();
    }
  };

  const handleBuddyTagSelect = (id: string) => {
    setSelectedBuddyTagId(id);
  };

  const handleSubmitBuddyTag = async () => {
    if (!selectedBuddyTagId) return;
    
    try {
      // Submit selected buddy tag - it gets accepted immediately
      const res = await fetch(`/api/assignments/${selectedBuddyTagId}/invites/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ status: 'accepted' })
      });
      
      if (res.ok) {
        // Mark unselected buddy tags as withdrawn
        const unselectedTags = buddyTags.filter(tag => tag.assignment_id !== selectedBuddyTagId);
        for (const tag of unselectedTags) {
          try {
            await fetch(`/api/assignments/${tag.assignment_id}/invites/respond`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify({ status: 'withdrawn' })
            });
          } catch (e) {
            console.error('Failed to withdraw unselected buddy tag:', e);
          }
        }
        
        // Show confirmation and reload
        setShowBuddyTagConfirmation(true);
        setTimeout(() => {
          setShowBuddyTagConfirmation(false);
          setBuddyTags([]);
          setSelectedBuddyTagId(null);
          loadProcessState(); // Reload to show accepted state
        }, 3000);
      }
    } catch (error) {
      console.error('Error submitting buddy tag:', error);
    }
  };

  const handleAssignmentSelect = async (id: number) => {
    const assignment = assignments.find(a => a.id === id);
    
    if (assignment?.isBuddyTag) {
      // For buddy tags, auto-submit immediately
      setSelectedAssignmentIds([id]);
      const newStatuses: {[key: string]: 'pending' | 'confirmed' | 'declined'} = {};
      newStatuses[String(id)] = 'pending';
      setAssignmentStatuses(newStatuses);
      setIsAssignmentCollapsed(true);
      
      try {
        const res = await fetch(`/api/assignments/${id}/invites/respond`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ status: 'applied' })
        });
        if (!res.ok) {
          console.error('Failed to submit buddy tag application:', id, await res.text());
        }
      } catch (error) {
        console.error('Error submitting buddy tag:', error);
      }
    } else {
      // Regular assignments allow multiple selection
    setSelectedAssignmentIds(prev => 
      prev.includes(id) 
        ? prev.filter(assignmentId => assignmentId !== id)
        : [...prev, id]
    );
    }
  };

  // NEW: Simplified flow handlers
  const handleNewAssignmentSelect = (assignmentId: string) => {
    
    setProcessState(prev => {
      const isSelected = prev.selectedIds.includes(assignmentId);
      const newSelectedIds = isSelected 
        ? prev.selectedIds.filter(id => id !== assignmentId)
        : [...prev.selectedIds, assignmentId];
      
      
      return {
        ...prev,
        selectedIds: newSelectedIds
      };
    });
  };

  // Sends the answers for all invitations: selected → applied, others → withdrawn with reason.
  // Each call is an idempotent status update, so a failed attempt can simply be repeated.
  const submitInviteResponses = async (selectedIds: string[], reasons: Record<string, string>) => {
    setIsSubmittingInvites(true);
    setInviteSubmitError(null);
    try {
      const responses = buildInviteResponses(processState.invitedAssignments, selectedIds, reasons);
      for (const response of responses) {
        const res = await fetch(`/api/assignments/${response.assignmentId}/invites/respond`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(response.status === 'withdrawn'
            ? { status: 'withdrawn', reason: response.reason }
            : { status: 'applied' })
        });
        if (!res.ok) throw new Error(`respond ${res.status}`);
      }
      setDeclineDraft(null);
      setDeclineReasons({});
      await loadProcessState();
    } catch (error) {
      console.error('Error submitting assignments:', error);
      setInviteSubmitError('Deine Antwort konnte nicht gespeichert werden. Bitte versuche es erneut.');
    } finally {
      setIsSubmittingInvites(false);
    }
  };

  const handleNewSubmitAssignments = async () => {

    if (processState.selectedIds.length === 0) {
      console.error('No assignments selected!');
      return;
    }

    const groups = groupUnselectedByMarket(processState.invitedAssignments, processState.selectedIds);
    if (groups.length > 0) {
      // Nothing is sent until every market that was not taken has a reason.
      setInviteSubmitError(null);
      setDeclineReasons(prev => Object.fromEntries(groups.map(group => [group.key, prev[group.key] || ''])));
      setDeclineDraft({ groups, selectedIds: [...processState.selectedIds] });
      return;
    }

    await submitInviteResponses(processState.selectedIds, {});
  };

  const handleAcceptAllInvites = async () => {
    const allIds = processState.invitedAssignments.map(a => a.id);
    setProcessState(prev => ({ ...prev, selectedIds: allIds }));
    await submitInviteResponses(allIds, {});
  };

  const handleSubmitDeclineReasons = async () => {
    if (!declineDraft || missingReasonKeys(declineDraft.groups, declineReasons).length > 0) return;
    await submitInviteResponses(declineDraft.selectedIds, declineReasons);
  };

  // Back to the selection without sending anything. The picks stay as they
  // were and typed reasons are kept for when "Auswählen" is pressed again.
  const handleBackToSelection = () => {
    if (isSubmittingInvites) return;
    setDeclineDraft(null);
    setInviteSubmitError(null);
  };

  useEffect(() => {
    if (!declineDraft) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') handleBackToSelection();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [declineDraft, isSubmittingInvites]);

  const handleNewSubmitReplacements = async () => {
    try {
      // First, mark the original rejected invitations as 'rejected_handled'
      // This prevents them from triggering the declined UI state
      for (const rejectedAssignment of processState.rejectedAssignments) {
        try {
          await fetch(`/api/assignments/${rejectedAssignment.id}/invites/respond`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ status: 'rejected_handled' })
          });
        } catch (e) {
          console.error('Failed to mark rejected as handled:', e);
        }
      }
      
      // Submit selected replacement assignments
      for (const assignmentId of processState.selectedIds) {
        await fetch(`/api/assignments/${assignmentId}/invites/respond`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ status: 'applied' })
        });
      }
      
      // Mark unselected replacement assignments as 'rejected_handled'
      // This prevents them from appearing again
      const unselectedReplacements = processState.replacementAssignments
        .filter(a => !processState.selectedIds.includes(a.id));
      
      for (const unselectedAssignment of unselectedReplacements) {
        try {
          await fetch(`/api/assignments/${unselectedAssignment.id}/invites/respond`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ status: 'rejected_handled' })
          });
        } catch (e) {
          console.error('Failed to mark unselected replacement as handled:', e);
        }
      }
      
      // Reload state
      await loadProcessState();
    } catch (error) {
      console.error('Error submitting replacements:', error);
    }
  };

  const handleNewAcknowledge = async () => {
    
    // Mark assignments as verstanden in database
    const assignmentIds = [
      ...processState.acceptedAssignments.map(a => a.id),
      ...processState.rejectedAssignments.map(a => a.id)
    ];
    
    // Update status to 'verstanden' for each assignment
    for (const assignmentId of assignmentIds) {
      try {
        await fetch(`/api/assignments/${assignmentId}/invites/respond`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ status: 'verstanden' })
        });
      } catch (e) {
        console.error('Failed to mark as verstanden:', e);
      }
    }
    
    // Immediately go to loading state
    setProcessState({
      stage: 'loading',
      invitedAssignments: [],
      waitingAssignments: [],
      acceptedAssignments: [],
      rejectedAssignments: [],
      replacementAssignments: [],
      selectedIds: []
    });
    
    // Load new assignments after short delay
    setTimeout(() => {
      loadProcessState();
    }, 500);
  };

  const handleSubmitAssignment = async () => {
    if (selectedAssignmentIds.length > 0) {
      // Get all available assignment IDs
      const allAvailableIds = assignments.map(a => a.id);
      const unselectedIds = allAvailableIds.filter(id => !selectedAssignmentIds.includes(id));
      
      // Optimistic: set pending for selected
      const newStatuses: {[key: string]: 'pending' | 'confirmed' | 'declined'} = {};
      selectedAssignmentIds.forEach(id => { newStatuses[String(id)] = 'pending'; });
    setAssignmentStatuses(newStatuses);
      setIsAssignmentCollapsed(true);
      
      // Update process to applied stage
      setCurrentProcess(prev => ({
        ...prev,
        stage: 'applied'
      }));
      
      try {
        // Submit selected assignments
        await Promise.all(selectedAssignmentIds.map(async (id) => {
          const res = await fetch(`/api/assignments/${id}/invites/respond`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ status: 'applied' })
          });
          if (!res.ok) {
            console.error('Failed to submit assignment application:', id, await res.text());
          }
        }));
        
        // Withdraw unselected assignments so they don't appear again
        await Promise.all(unselectedIds.map(async (id) => {
          const res = await fetch(`/api/assignments/${id}/invites/respond`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ status: 'withdrawn' })
          });
          if (!res.ok) {
            console.error('Failed to withdraw unselected assignment:', id, await res.text());
          }
        }));
      } catch (error) {
        console.error('Error submitting assignments:', error);
      }
    }
  };



  const handleAssignmentInfoClick = (e: React.MouseEvent, assignment: typeof assignmentSelectionMock[0]) => {
    e.stopPropagation(); // Prevent triggering the parent card onClick
    setSelectedAssignment(assignment);
    setShowDetailsModal(true);
  };

  const handleReplacementSelect = (id: number) => {
    const maxReplacements = selectedAssignmentIds.filter(assignmentId => assignmentStatuses[assignmentId] === 'declined').length;
    
    setSelectedReplacementIds(prev => {
      if (prev.includes(id)) {
        // If already selected, remove it
        return prev.filter(assignmentId => assignmentId !== id);
      } else if (prev.length < maxReplacements) {
        // If not selected and under limit, add it
        return [...prev, id];
      } else {
        // If at limit, don't add
        return prev;
      }
    });
  };

  const handleSubmitReplacement = async () => {
    if (selectedReplacementIds.length > 0) {
      // Get all available replacement assignment IDs
      const allReplacementIds = replacementAssignments.map(a => a.id);
      const unselectedReplacementIds = allReplacementIds.filter(id => !selectedReplacementIds.includes(id));
      
      // Optimistic update: set replacement assignments as pending
      const newReplacementStatuses: {[key: number]: 'pending' | 'confirmed' | 'declined'} = {};
      selectedReplacementIds.forEach(id => {
        newReplacementStatuses[id] = 'pending';
      });
      setReplacementStatuses(newReplacementStatuses);
      
      try {
        // Submit selected replacement assignments
        await Promise.all(selectedReplacementIds.map(async (id) => {
          const res = await fetch(`/api/assignments/${id}/invites/respond`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ status: 'applied' })
          });
          if (!res.ok) {
            console.error('Failed to submit replacement application:', id, await res.text());
          }
        }));
        
        // Withdraw unselected replacement assignments
        await Promise.all(unselectedReplacementIds.map(async (id) => {
          const res = await fetch(`/api/assignments/${id}/invites/respond`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ status: 'withdrawn' })
          });
          if (!res.ok) {
            console.error('Failed to withdraw unselected replacement:', id, await res.text());
          }
        }));
        
        // Update main assignment statuses to pending (waiting for approval)
        const pendingStatuses: {[key: string]: 'pending' | 'confirmed' | 'declined'} = {};
        selectedReplacementIds.forEach(id => {
          pendingStatuses[String(id)] = 'pending';
        });
        setAssignmentStatuses(pendingStatuses);
        
        // Update selected assignment IDs to the replacement ones
        setSelectedAssignmentIds(selectedReplacementIds);
        
        // Update process with replacement IDs and set to waiting
        setCurrentProcess(prev => ({
          ...prev,
          replacementIds: selectedReplacementIds,
          stage: 'waiting'
        }));
        
        // Clear replacement states and hide replacement section
      setSelectedReplacementIds([]);
      setReplacementStatuses({});
      setShowReplacementAssignments(false);
      
      } catch (error) {
        console.error('Error submitting replacement assignments:', error);
      }
    }
  };

  // Helper Date Functions
  const isDateToday = (date: Date): boolean => {
    if (!date) return false;
    const today = new Date();
    return date.getDate() === today.getDate() &&
           date.getMonth() === today.getMonth() &&
           date.getFullYear() === today.getFullYear();
  };

  const getCalendarDaysUntil = (date: Date): number => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const targetDate = new Date(date);
    targetDate.setHours(0, 0, 0, 0);
    const diffTime = targetDate.getTime() - today.getTime();
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  };

  // Determine which assignment to display: always show next upcoming if available
  const displayedAssignment = nextAssignment;
  const assignmentDate = displayedAssignment?.start_ts ? new Date(displayedAssignment.start_ts) : null;
  const endDate = displayedAssignment?.end_ts ? new Date(displayedAssignment.end_ts) : null;
  const isAssignmentForToday = assignmentDate ? isDateToday(assignmentDate) : false;
  const daysUntilAssignment = assignmentDate ? getCalendarDaysUntil(assignmentDate) : 0;

  let cardTitle = einsatzStatus === "started" && !isAssignmentForToday ? "Offener Einsatz" : isAssignmentForToday ? "Heutiger Einsatz" : "Nächster Einsatz";
  let daysIndicatorValue: number | null = null;
  let daysIndicatorUnit: string | null = null;

  if (displayedAssignment && !isAssignmentForToday && daysUntilAssignment >= 0) {
    daysIndicatorValue = daysUntilAssignment;
    if (daysUntilAssignment === 1) {
      daysIndicatorUnit = "Tag";
    } else {
      daysIndicatorUnit = "Tage";
    }
  }

  return (
    <>
        {/* CSS for loading skeleton animation */}
        <style jsx>{`
          .animate-skeleton-fade {
            animation: skeleton-fade 0.7s ease-in-out infinite alternate;
          }
          @keyframes skeleton-fade {
            0% { opacity: 0.4; }
            100% { opacity: 0.8; }
          }
        `}</style>
        
        {/* Welcome section specific to Einsatz Page - can use a general greeting or a specific one */}
        <section className="mb-6">
          {/* Example of a page-specific greeting if needed, otherwise SiteLayout provides one */}
          <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-gray-100 mb-1">Deine Einsätze</h1>
          <div className="text-gray-600 dark:text-gray-400">
            <div className="inline-block typing-animation typing-container" style={{animationDuration: '2.5s', width: 'fit-content'}}>
              Verwalte hier deine geplanten Einsätze.
            </div>
          </div>
        </section>

        {(unfinishedVisits.length > 0 || scheduledVisit) && <div className="mb-4 space-y-2">
          <label id="visit-choice-label" className="text-sm font-medium text-gray-700 dark:text-gray-300">Einsatz auswählen</label>
          <Select value={nextAssignment?.id || undefined} onValueChange={selectDisplayedVisit}
            disabled={Boolean(checkoutTargetRef.current) || isStartingEinsatz || isUploadingPhoto || isCompletingEinsatz}>
            <SelectTrigger aria-labelledby="visit-choice-label" className="w-full rounded-lg"><SelectValue placeholder="Einsatz auswählen" /></SelectTrigger>
            <SelectContent>{[...unfinishedVisits, ...(scheduledVisit && !unfinishedVisits.some(visit => visit.id === scheduledVisit.id) ? [scheduledVisit] : [])].map(visit =>
              <SelectItem key={visit.id} value={visit.id}>{unfinishedVisits.some(open => open.id === visit.id) ? 'Offen' : 'Geplant'} · {String(visit.start_ts).slice(0, 10).split('-').reverse().join('.')} · {visit.location_text || visit.title}</SelectItem>
            )}</SelectContent>
          </Select>
        </div>}
        {visitLoadError && <div role="alert" className="mb-4 flex items-center gap-2 text-sm text-red-600">{visitLoadError}<Button variant="outline" size="sm" onClick={() => void loadNextAssignment()}>Erneut laden</Button></div>}
        {/* Today's Planned Einsatz / Next Einsatz */}
        <Card className="mb-6 border-blue-300 dark:border-blue-700 shadow-lg">
          <CardHeader className="bg-gradient-to-r from-blue-500 to-indigo-600 text-white rounded-t-lg flex flex-row justify-between items-center py-3 px-4">
            <div>
              <CardTitle className="flex items-center text-lg md:text-xl">
                <Briefcase className="mr-2 h-5 w-5" /> {cardTitle}
              </CardTitle>
              <CardDescription className="text-blue-100 mt-0.5 text-xs md:text-sm">
                {assignmentDate ? assignmentDate.toLocaleDateString('de-DE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''}
              </CardDescription>
            </div>
            {displayedAssignment && daysIndicatorValue !== null && daysIndicatorUnit !== null && (
              <div className="text-right">
                <p className="text-2xl font-bold">{daysIndicatorValue}</p>
                <p className="text-xs uppercase -mt-1">{daysIndicatorUnit}</p>
              </div>
            )}
          </CardHeader>
          <CardContent className="pt-4">
            {nextAssignmentLoading ? (
              // Loading Skeleton
              <div className="space-y-3">
                <div className="h-5 bg-gray-200 rounded w-3/4 animate-skeleton-fade"></div>
                <div className="h-6 bg-gray-200 rounded-full w-24 animate-skeleton-fade"></div>
                <div className="flex items-center">
                  <div className="h-4 w-4 bg-gray-200 rounded mr-1.5 animate-skeleton-fade"></div>
                  <div className="h-4 bg-gray-100 rounded w-1/2 animate-skeleton-fade"></div>
                </div>
                <div className="mt-4 h-14 bg-gray-100 rounded-full animate-skeleton-fade"></div>
              </div>
            ) : !displayedAssignment ? (
              <div className="p-6 rounded-xl bg-gradient-to-br from-blue-50 to-indigo-50 dark:from-blue-900/20 dark:to-indigo-900/20 border border-blue-200 dark:border-blue-800">
                <div className="flex flex-col items-center justify-center py-4">
                  <div className="w-16 h-16 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center mb-4">
                    <Calendar className="h-8 w-8 text-white" />
                  </div>
                  <h3 className="text-base font-semibold text-blue-900 dark:text-blue-100 mb-1">
                    Kein Einsatz für heute geplant
                  </h3>
                  <p className="text-sm text-blue-700 dark:text-blue-300 text-center max-w-xs">
                    Dein nächster Einsatz wird hier angezeigt, sobald er verfügbar ist.
                  </p>
                </div>
              </div>
            ) : (
            <>
            <h3 className="text-lg font-semibold text-gray-800 dark:text-gray-200">{displayedAssignment.location_text || displayedAssignment.title}</h3>
            {/* Time and Notes pills */}
            <div className="mb-2 mt-1 flex items-center gap-2">
              <div className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-gradient-to-r from-blue-500 to-indigo-600 text-white shadow-sm">
                <Clock className="h-3.5 w-3.5 mr-1" /> 
                <span className="text-xs font-medium">{displayedAssignment?.start_ts && displayedAssignment?.end_ts ? `${displayedAssignment.start_ts.substring(11, 16)}-${displayedAssignment.end_ts.substring(11, 16)}` : ''}</span>
              </div>
              {/* Market pill - always visible */}
              <div 
                className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-gradient-to-r from-purple-500 to-pink-500 text-white shadow-sm cursor-pointer hover:from-purple-600 hover:to-pink-600 transition-all"
                onClick={async () => {
                  setShowMarketPopup(true);
                  setMarketLoading(true);
                  try {
                    const body = {
                      market_id: displayedAssignment?.matched_market_id || null,
                      location_text: displayedAssignment?.location_text || displayedAssignment?.address || '',
                      postal_code: displayedAssignment?.postal_code || '',
                      city: displayedAssignment?.city || '',
                    };
                    const res = await fetch('/api/me/markets/resolve', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify(body),
                    });
                    if (res.ok) {
                      const data = await res.json();
                      setMarketData(data?.market || null);
                    } else {
                      setMarketData(null);
                    }
                  } catch {
                    setMarketData(null);
                  } finally {
                    setMarketLoading(false);
                  }
                }}
              >
                <Store className="h-3.5 w-3.5 mr-1" />
                <span className="text-xs font-medium">Markt</span>
              </div>
              
              {/* Notes pill - only show if there's a note */}
              {currentAssignmentNote && (
                <div 
                  className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-sm cursor-pointer hover:from-amber-600 hover:to-orange-700 transition-all"
                  onClick={() => {
                    setShowNotesPopup(true);
                  }}
                >
                  <FileText className="h-3.5 w-3.5 mr-1" /> 
                  <span className="text-xs font-medium">Wichtige Einsatz Info!</span>
                </div>
              )}
            </div>
            <div 
              className="text-sm text-gray-600 dark:text-gray-400 flex items-center cursor-pointer hover:text-blue-600 dark:hover:text-blue-400 transition-colors mb-3"
              onClick={() => displayedAssignment && handleAddressClick(displayedAssignment.address || displayedAssignment.location_text || '')}
            >
              <MapPin className="h-4 w-4 mr-1.5 text-blue-500" /> {displayedAssignment?.address || displayedAssignment?.location_text || ''}
            </div>
            </>
            )}
            {/* Special Status - Show when user is in any special status */}
            {(() => {
              const specialStatusType = activeSpecialStatus?.status_type || displayedAssignment?.special_status;
              
              // Helper function to get styling for each special status
              const getSpecialStatusStyling = (status: string) => {
                switch (status) {
                  case 'krankenstand':
                    return {
                      bg: 'bg-gradient-to-br from-rose-50 via-red-50/50 to-rose-100/80 dark:from-rose-950/40 dark:via-red-900/20 dark:to-rose-900/30',
                      border: 'border-rose-200/60 dark:border-rose-700/50',
                      icon: <Thermometer className="h-5 w-5 text-red-500 mr-3 ml-0.5 flex-shrink-0 drop-shadow-sm" />,
                      titleColor: 'text-red-700 dark:text-red-300',
                      subtitleColor: 'text-red-600/75 dark:text-red-400/80',
                      label: 'Krankenstand'
                    };
                  case 'notfall':
                    return {
                      bg: 'bg-gradient-to-br from-orange-50 via-amber-50/50 to-orange-100/80 dark:from-orange-950/40 dark:via-amber-900/20 dark:to-orange-900/30',
                      border: 'border-orange-200/60 dark:border-orange-700/50',
                      icon: <AlertTriangle className="h-5 w-5 text-orange-500 mr-3 ml-0.5 flex-shrink-0 drop-shadow-sm" />,
                      titleColor: 'text-orange-700 dark:text-orange-300',
                      subtitleColor: 'text-orange-600/75 dark:text-orange-400/80',
                      label: 'Sonderfall'
                    };
                  case 'urlaub':
                    return {
                      bg: 'bg-gradient-to-br from-blue-50 via-sky-50/50 to-blue-100/80 dark:from-blue-950/40 dark:via-sky-900/20 dark:to-blue-900/30',
                      border: 'border-blue-200/60 dark:border-blue-700/50',
                      icon: <Calendar className="h-5 w-5 text-blue-500 mr-3 ml-0.5 flex-shrink-0 drop-shadow-sm" />,
                      titleColor: 'text-blue-700 dark:text-blue-300',
                      subtitleColor: 'text-blue-600/75 dark:text-blue-400/80',
                      label: 'Urlaub'
                    };
                  case 'zeitausgleich':
                    return {
                      bg: 'bg-gradient-to-br from-yellow-50 via-amber-50/50 to-yellow-100/80 dark:from-yellow-950/40 dark:via-amber-900/20 dark:to-yellow-900/30',
                      border: 'border-yellow-200/60 dark:border-yellow-700/50',
                      icon: <Clock className="h-5 w-5 text-yellow-600 mr-3 ml-0.5 flex-shrink-0 drop-shadow-sm" />,
                      titleColor: 'text-yellow-700 dark:text-yellow-300',
                      subtitleColor: 'text-yellow-600/75 dark:text-yellow-400/80',
                      label: 'Zeitausgleich'
                    };
                  default:
                    return null;
                }
              };

              const styling = getSpecialStatusStyling(specialStatusType);
              
              return isAssignmentForToday && (activeSpecialStatus?.is_active || displayedAssignment?.special_status) && styling && (
                <div className={`mt-4 p-4 rounded-xl border shadow-lg backdrop-blur-sm ${styling.bg} ${styling.border}`}>
                  <div className="flex items-center">
                    {styling.icon}
                    <div className="flex-1">
                      <p className={`font-semibold text-sm ${styling.titleColor} mb-0.5`}>
                        Du kannst diesen Einsatz nicht wahrnehmen
                      </p>
                      <p className={`text-xs ${styling.subtitleColor}`}>
                        Du bist im {styling.label}
                      </p>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Swipe to Start Einsatz - available from beginning of assignment day, status is idle, and not sick or in emergency */}
                          {isAssignmentForToday && einsatzStatus === "idle" && !isSwiped && !activeSpecialStatus?.is_active && !displayedAssignment?.special_status && (
              <div className="mt-4">
                <div 
                  ref={swipeContainerRef}
                  className={`relative w-full h-14 bg-gray-100 dark:bg-gray-800 rounded-full p-1 select-none flex items-center justify-center shadow-inner overflow-hidden ${isStartingEinsatz ? 'pointer-events-none' : ''}`}
                  onTouchStart={handleTouchStart}
                  onTouchMove={handleTouchMove}
                  onTouchEnd={handleTouchEnd}
                  onMouseDown={handleMouseDown}
                >
                  <div 
                    ref={swipeButtonRef}
                    className="absolute left-1 top-1 flex items-center justify-center w-12 h-12 bg-blue-500 rounded-full shadow-md z-10 touch-none"
                    style={{
                      transform: `translateX(${swipePosition}px)`,
                      transition: isSwipeAnimating ? 'transform 0.3s ease-out' : 'none'
                    }}
                  >
                    <ChevronRight className="h-6 w-6 text-white" />
                  </div>
                  {isStartingEinsatz ? (
                    <span className="flex items-center gap-2 text-sm font-medium text-gray-600 dark:text-gray-300">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {ASSIGNMENT_LOCATION_TRACKING_ENABLED ? 'Standort wird geprüft...' : 'Einsatz wird gestartet...'}
                    </span>
                  ) : (
                    <span className={`text-sm font-medium transition-opacity duration-300 ${swipePosition > 20 ? 'opacity-0' : 'opacity-100 text-gray-700 dark:text-gray-300'}`}>
                      Swipe zum Starten
                    </span>
                  )}
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2 text-center">Bestätige hier den Beginn deines Einsatzes.</p>
              </div>
            )}
            
            {/* Completed Status - Show when einsatz is completed */}
            {isAssignmentForToday && einsatzStatus === "completed" && (
                <div className="mt-4 p-3 rounded-lg bg-sky-50 dark:bg-sky-900/30 border border-sky-300 dark:border-sky-700 flex items-center justify-center">
                    <CheckCircle2 className="h-5 w-5 text-sky-500 mr-2" />
                    <p className="text-sm font-medium text-sky-600 dark:text-sky-400">Einsatz abgeschlossen</p>
                </div>
            )}
            

            {/* Confirmation message after swipe, if assignment was for today */}
             {isAssignmentForToday && isSwiped && einsatzStatus === "started" && (
                <div className="mt-4 p-3 rounded-lg bg-green-50 dark:bg-green-900/30 border border-green-300 dark:border-green-700 flex items-center justify-center">
                    <CheckCircle2 className="h-5 w-5 text-green-500 mr-2" />
                    <p className="text-sm font-medium text-green-600 dark:text-green-400">Einsatz gestartet!</p>
                </div>
            )}
            {/* If not for today, maybe show a placeholder or different info if needed, for now it's blank if no swipe */}
            {displayedAssignment && !isAssignmentForToday && einsatzStatus !== "started" && (
                 <div className="mt-4 p-3 rounded-lg bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-center">
                    <p className="text-sm text-gray-600 dark:text-gray-400">Dieser Einsatz ist für einen zukünftigen Tag geplant.</p>
                 </div>
            )}
          </CardContent>
        </Card>

        {/* Einsatz Control: Start / In Progress / Finish */}
        {/* The existing button to start Einsatz is now removed if the swipe toggle is the primary way */}
        {/* {einsatzStatus === "idle" && !isSwiped && (
          <Card className="mb-6 shadow-md">
// ... existing code ...
          </Card>
        )} */}

        {einsatzStatus === "started" && (
          <Card className="mb-6 border-green-300 dark:border-green-700 shadow-xl bg-gradient-to-br from-green-50 dark:from-green-900/30 to-transparent">
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center text-green-600 dark:text-green-400">
                <div className="relative flex items-center mr-2">
                    <div className="absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75 animate-ping"></div>
                    <PlayCircle className="h-5 w-5 text-green-500" />
                </div>
                Einsatz aktiv
              </CardTitle>
            </CardHeader>
            <CardContent className="text-center">
              <div className="text-5xl font-bold my-4 text-gray-800 dark:text-gray-100">{formatTime(remainingTime)}</div>
              <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">{!isAssignmentForToday ? 'Dieser Einsatz ist noch offen. Ergänze die Fotos und bestätige die tatsächliche Endzeit.' : remainingTime === 0 ? 'Geplantes Ende erreicht. Bitte Fotos ergänzen und den Einsatz abschließen.' : 'Verbleibende Zeit. Dein Einsatz wird erfasst.'}</p>
              
              {/* Action buttons */}
              <div className="space-y-3">
                {isAssignmentForToday && (
                <Button 
                  onClick={handleAbweichendePause}
                  disabled={abweichendePauseSubmitted}
                  className={`w-full py-2.5 transition-all duration-200 ${
                    abweichendePauseSubmitted 
                      ? "bg-green-500 hover:bg-green-500 text-white" 
                      : "bg-blue-500 hover:bg-blue-600 text-white"
                  }`}
                >
                  {abweichendePauseSubmitted ? (
                    <>
                      <CheckCircle2 className="mr-2 h-4 w-4" />
                      Gemeldet
                    </>
                  ) : (
                    "Ich mache Pause außerhalb von 12–14 Uhr"
                  )}
                </Button>
                )}
                
                <Button 
                  onClick={handleEarlyEnd}
                  disabled={nextAssignmentLoading || isCompletingEinsatz || isUploadingPhoto}
                  variant="outline"
                  className="w-full py-2.5 border-rose-200 dark:border-rose-700 text-red-600 dark:text-red-400 hover:bg-rose-50 dark:hover:bg-rose-900/20"
                >
                  Einsatz abschließen
                </Button>
                {checkoutTargetRef.current && !showPhotoUploadModal && !showHistoricalCheckout && !showEarlyEndModal && (
                  <Button type="button" variant="ghost" disabled={isCompletingEinsatz || isUploadingPhoto} onClick={cancelCheckout}>Abschluss abbrechen</Button>
                )}
              </div>
            </CardContent>
          </Card>
        )}
        
        {/* Einsatz abgeschlossen Card - show when completed OR when both timestamps exist from tracking data */}
        {completedVisit && (
          <Card className="mb-6 border-sky-300 dark:border-sky-700 shadow-lg bg-gradient-to-br from-sky-50 dark:from-sky-900/40 to-transparent">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center text-sky-600 dark:text-sky-400">
                <CheckCircle2 className="mr-2.5 h-6 w-6" />
                Einsatz abgeschlossen
              </CardTitle>
            </CardHeader>
            <CardContent className="text-center">
              <div className="my-4 space-y-2">
                <p className="text-lg font-semibold text-gray-800 dark:text-gray-100">Einsatz vom {String(completedVisit.start_ts).slice(0, 10).split('-').reverse().join('.')} ist abgeschlossen.</p> {/* Clarified "for today" */}
                <div className="bg-gray-100 dark:bg-gray-800 p-3 rounded-md text-sm text-gray-700 dark:text-gray-300">
                  <Info className="inline-block h-4 w-4 mr-1.5 mb-0.5 text-sky-500" />
                  Bitte vergiss nicht, deine genauen Arbeits- und Pausenzeiten im <strong>Demotool</strong> einzutragen.
                </div>
              </div>

            </CardContent>
          </Card>
        )}

        {/* Newcomer Date Selection Card */}
        {!showBuddyTagConfirmation ? (
          buddyTags.length > 0 ? (
          <Card className="mb-6 border-dashed border-blue-400 dark:border-blue-600 shadow-sm">
            <CardHeader>
              <CardTitle className="text-blue-600 dark:text-blue-400 text-center">
                Suche dir <span className="text-blue-600 dark:text-blue-400">deinen</span> <span className="bg-gradient-to-r from-purple-500 to-pink-500 bg-clip-text text-transparent">Buddy Tag</span> <span className="text-blue-600 dark:text-blue-400">selber aus!</span>
              </CardTitle>
              <CardDescription className="text-gray-600 dark:text-gray-400 text-center">Bitte wähle einen der vorgeschlagenen Termine für deinen nächsten Einsatz aus.</CardDescription>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                {buddyTags.map((buddyTag) => (
                  <div
                    key={buddyTag.assignment_id}
                    className={`p-2.5 border-2 rounded-lg cursor-pointer transition-all relative min-h-[100px]
                                ${selectedBuddyTagId === buddyTag.assignment_id 
                                  ? 'border-purple-500 bg-purple-50 dark:bg-purple-900/30 shadow-md scale-105' 
                                  : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 hover:shadow-sm'}`}
                    onClick={() => handleBuddyTagSelect(buddyTag.assignment_id)}
                  >
                    <div className="flex flex-col relative">
                      <div className="text-base font-medium text-gray-800 dark:text-gray-200">
                        {new Date(buddyTag.assignment.start_ts).toLocaleDateString('de-DE', { 
                          weekday: 'short', 
                          day: '2-digit', 
                          month: '2-digit', 
                          year: 'numeric' 
                        })}
                      </div>
                      <div className="text-sm text-gray-600 dark:text-gray-400 mt-1 mb-1.5">
                        {buddyTag.assignment.location_text}
                      </div>
                      <div className="flex items-center justify-between">
                        <div className="relative inline-flex">
                          <div className="absolute inset-0 bg-white dark:bg-white opacity-30 rounded-full"></div>
                          <Badge className="relative text-xs font-medium px-2 py-0.5 bg-gradient-to-r from-blue-500 to-indigo-600 text-white border-0 shadow-sm whitespace-nowrap rounded-full">
                            <span className="flex items-center">
                              {`${new Date(buddyTag.assignment.start_ts).getUTCHours().toString().padStart(2, '0')}:${new Date(buddyTag.assignment.start_ts).getUTCMinutes().toString().padStart(2, '0')}-${new Date(buddyTag.assignment.end_ts).getUTCHours().toString().padStart(2, '0')}:${new Date(buddyTag.assignment.end_ts).getUTCMinutes().toString().padStart(2, '0')}`}
                            </span>
                          </Badge>
                        </div>
                        {buddyTag.buddy_name && (
                          <Badge className="text-xs font-medium px-2 py-0.5 bg-gradient-to-r from-purple-500 to-pink-500 text-white border-0 shadow-sm whitespace-nowrap rounded-full">
                            <span className="flex items-center">Buddy: {buddyTag.buddy_name}</span>
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <Button 
                className="w-full mt-4 bg-gradient-to-r from-purple-500 to-pink-500 hover:from-purple-600 hover:to-pink-600 text-white border-0 shadow-md"
                onClick={handleSubmitBuddyTag}
                disabled={selectedBuddyTagId === null}
              >
                <Check className="mr-2 h-4 w-4" /> Auswahl bestätigen
              </Button>
            </CardContent>
          </Card>
          ) : null
        ) : (
          <div className="w-full max-w-md mx-auto mb-6">
            <div className="relative">
              {/* Outer glow effect */}
              <div className="absolute inset-0 bg-gradient-to-r from-purple-400 via-purple-500 to-pink-500 rounded-lg blur-sm opacity-75 animate-pulse"></div>
              
              {/* Main card */}
              <Card className="relative bg-gradient-to-r from-purple-400 via-purple-500 to-pink-500 border-0 shadow-xl overflow-hidden">
                {/* Animated background pattern */}
                <div className="absolute inset-0 bg-gradient-to-r from-purple-400/20 via-purple-500/20 to-pink-500/20 animate-pulse"></div>
                
                {/* Content */}
                <CardContent className="relative p-0">
                  <div className="text-center">
                    <div className="flex items-center justify-center h-[140px] w-full px-4">
                      <div className="bg-white/10 backdrop-blur-sm rounded-lg p-4 border border-white/20 text-center">
                        <div className="text-white">
                          <div className="text-lg font-semibold mb-2">✓ Buddy Tag bestätigt!</div>
                          <div className="text-sm">Dein Buddy Tag wurde erfolgreich bestätigt.</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        )}

        {/* Assignment Selection Card - NEW FLOW */}
        {(() => {
          return null;
        })()}
        {processState.stage === 'loading' ? (
          // Loading state
          <Card className="mb-6 border-dashed border-gray-400 dark:border-gray-600 shadow-sm">
            <CardContent className="flex items-center justify-center py-8">
                  <div className="text-center">
                <Loader2 className="h-8 w-8 text-gray-400 animate-spin mx-auto mb-3" />
                <p className="text-gray-600 dark:text-gray-400">Prüfe Anfragen...</p>
                        </div>
            </CardContent>
          </Card>
        ) : processState.stage === 'idle' ? (
          // No invitations state
          <Card className="mb-6 border-dashed border-blue-400 dark:border-blue-600 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-blue-600 dark:text-blue-400 text-center text-lg">
                <span className="bg-gradient-to-r from-blue-500 to-indigo-600 bg-clip-text text-transparent">Einsatz-Anfragen</span>
              </CardTitle>
              <CardDescription className="text-gray-600 dark:text-gray-400 text-center text-sm">
                Aktuell sind keine neuen Einladungen verfügbar.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex items-center justify-center py-4">
              <div className="text-center">
                <UserCheck className="h-12 w-12 text-blue-300 dark:text-blue-700 mx-auto mb-2" />
                <p className="text-gray-500 dark:text-gray-500 text-xs">Schau später wieder vorbei!</p>
              </div>
            </CardContent>
          </Card>
        ) : processState.stage === 'select_assignment' ? (
          // NEW: Assignment selection UI
          <Card className="mb-6 border-dashed border-blue-400 dark:border-blue-600 shadow-sm">
            <CardHeader>
              <CardTitle className="text-gray-600 dark:text-gray-400 text-center">
                Suche dir <span className="text-gray-600 dark:text-gray-400">deinen</span> <span className="bg-gradient-to-r from-blue-500 to-indigo-600 bg-clip-text text-transparent">nächsten Einsatz</span> <span className="text-gray-600 dark:text-gray-400">selber aus!</span>
              </CardTitle>
              <CardDescription className="text-gray-600 dark:text-gray-400 text-center">
                Wähle einen verfügbaren Einsatz für die kommenden Tage aus.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div 
                className="space-y-3 max-h-[280px] overflow-y-auto py-3 px-4 [&::-webkit-scrollbar]:hidden"
                style={{
                  scrollbarWidth: 'none',
                  msOverflowStyle: 'none'
                }}
              >
                {processState.invitedAssignments.map((assignment) => (
                  <div
                    key={assignment.id}
                    className={`p-2.5 border rounded-lg cursor-pointer transition-all relative min-h-[80px]
                                ${processState.selectedIds.includes(assignment.id) 
                                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/30 shadow-md scale-105 z-10' 
                                  : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 hover:shadow-sm z-0'}`}
                    onClick={() => handleNewAssignmentSelect(assignment.id)}
                  >
                    <button 
                      className="absolute top-3 right-3 text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300 opacity-40 hover:opacity-100 transition-opacity"
                      onClick={(e) => handleAssignmentInfoClick(e, assignment)}
                      aria-label="Mehr Details"
                    >
                      <Info className="h-4 w-4" />
                    </button>
                    <div className="flex flex-col">
                      <div className="text-base font-medium text-gray-800 dark:text-gray-200 mb-1">
                        {assignment.date}
                    </div>
                      <div className="flex items-center justify-between">
                        <div className="text-sm text-gray-600 dark:text-gray-400">
                          {assignment.location}
                  </div>
                        <div className="relative inline-flex">
                          <div className="absolute inset-0 bg-white dark:bg-white opacity-30 rounded-full"></div>
                          <Badge className="relative text-xs font-medium px-1.5 py-0.5 bg-gradient-to-r from-blue-500 to-indigo-600 text-white border-0 shadow-sm whitespace-nowrap rounded-full text-[10px]">
                            <span className="flex items-center">{assignment.time}</span>
                          </Badge>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3 px-4">
                <Button
                  variant="outline"
                  className="w-full px-2 border-green-500 text-green-700 hover:bg-green-50 hover:text-green-800 dark:border-green-600 dark:text-green-400 dark:hover:bg-green-900/20"
                  onClick={handleAcceptAllInvites}
                  disabled={isSubmittingInvites || processState.invitedAssignments.length === 0}
                >
                  {isSubmittingInvites && !declineDraft
                    ? <Loader2 className="h-4 w-4 animate-spin" />
                    : 'Alle annehmen'}
                </Button>
                <Button
                  className="w-full px-2 bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 text-white"
                  onClick={handleNewSubmitAssignments}
                  disabled={processState.selectedIds.length === 0 || isSubmittingInvites}
                >
                  Auswählen
                </Button>
              </div>
              {inviteSubmitError && !declineDraft && (
                <p className="mt-2 text-center text-xs text-red-600 dark:text-red-400">{inviteSubmitError}</p>
              )}
                </CardContent>
              </Card>
        ) : ['waiting', 'accepted', 'declined', 'partially_accepted'].includes(processState.stage) ? (
          // NEW: Status UI (waiting/accepted/declined)
          <Card className="mb-6 border-dashed border-blue-400 dark:border-blue-600 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-blue-600 dark:text-blue-400 text-center text-lg">
                <span className="bg-gradient-to-r from-blue-500 to-indigo-600 bg-clip-text text-transparent">Einsatz-Anfragen</span>
              </CardTitle>
              <CardDescription className="text-gray-600 dark:text-gray-400 text-center text-sm">
                {processState.stage === 'waiting' && "Du bist in der Warteschlange für diese Termine."}
                {processState.stage === 'accepted' && "Deine Einsätze wurden bestätigt!"}
                {processState.stage === 'declined' && "Leider war jemand schneller als du."}
                {processState.stage === 'partially_accepted' && "Einige deiner Einsätze wurden bestätigt."}
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-0">
              {([...processState.waitingAssignments, ...processState.acceptedAssignments, ...processState.rejectedAssignments].length > 0) && (
                <div className="space-y-3">
                  {[...processState.waitingAssignments, ...processState.acceptedAssignments, ...processState.rejectedAssignments].map((assignment) => {
                  const isAccepted = processState.acceptedAssignments.some(a => a.id === assignment.id);
                  const isRejected = processState.rejectedAssignments.some(a => a.id === assignment.id);
                  const isWaiting = processState.waitingAssignments.some(a => a.id === assignment.id);
                  
                  return (
                    <div key={assignment.id} className="p-2.5 border rounded-lg relative min-h-[80px] border-gray-200 dark:border-gray-700">
                      <div className="flex flex-col">
                        <div className="text-base font-medium text-gray-800 dark:text-gray-200 mb-1">
                          {assignment.date}
            </div>
                        <div className="flex items-center justify-between">
                          <div className="text-sm text-gray-600 dark:text-gray-400">
                            {assignment.location}
          </div>
                          <div className="flex items-center space-x-2">
                            <div className="relative inline-flex">
                              <div className="absolute inset-0 bg-white dark:bg-white opacity-30 rounded-full"></div>
                              <Badge className="relative text-xs font-medium px-1.5 py-0.5 bg-gradient-to-r from-blue-500 to-indigo-600 text-white border-0 shadow-sm whitespace-nowrap rounded-full text-[10px]">
                                <span className="flex items-center">{assignment.time}</span>
                              </Badge>
                            </div>
                            {isWaiting && (
                              <Loader2 className="h-4 w-4 text-orange-400 animate-spin" />
                            )}
                            {isAccepted && (
                              <Check className="h-4 w-4 text-green-500" />
                            )}
                            {isRejected && (
                              <X className="h-4 w-4 text-red-500" />
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                  })}
                </div>
              )}
              
              {/* Show replacement assignments if needed */}
              {(processState.stage === 'declined' || processState.stage === 'partially_accepted') && (
                <>
                  <Separator className="my-4" />
                  <div className="text-sm text-gray-600 dark:text-gray-400 mb-3">
                    {processState.rejectedAssignments.length > 0 
                      ? `Wähle ${processState.rejectedAssignments.length} Ersatztermin${processState.rejectedAssignments.length > 1 ? 'e' : ''}:`
                      : 'Wähle Ersatztermine aus:'}
                  </div>
                  {processState.replacementAssignments.length > 0 ? (
                    <div className="space-y-3">
                      {processState.replacementAssignments.map((assignment) => (
                      <div
                        key={assignment.id}
                        className={`p-2.5 border rounded-lg cursor-pointer transition-all relative min-h-[80px]
                                    ${processState.selectedIds.includes(assignment.id) 
                                      ? 'border-orange-500 bg-orange-50 dark:bg-orange-900/30 shadow-md scale-105 z-10' 
                                      : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 hover:shadow-sm z-0'}`}
                        onClick={() => handleNewAssignmentSelect(assignment.id)}
                      >
                        <div className="flex flex-col">
                          <div className="text-base font-medium text-gray-800 dark:text-gray-200 mb-1">
                            {assignment.date}
                          </div>
                          <div className="flex items-center justify-between">
                            <div className="text-sm text-gray-600 dark:text-gray-400">
                              {assignment.location}
                            </div>
                            <div className="relative inline-flex">
                              <div className="absolute inset-0 bg-white dark:bg-white opacity-30 rounded-full"></div>
                              <Badge className="relative text-xs font-medium px-1.5 py-0.5 bg-gradient-to-r from-orange-500 to-red-600 text-white border-0 shadow-sm whitespace-nowrap rounded-full text-[10px]">
                                <span className="flex items-center">{assignment.time}</span>
                              </Badge>
                            </div>
                          </div>
                        </div>
                      </div>
                                          ))}
                    </div>
                  ) : (
                    <div className="text-center py-4 text-gray-500 dark:text-gray-400 text-sm">
                      Einige Termine wurden nicht angenommen. Zurzeit gibt es noch keinen Ersatztermin. Die Admins melden sich mit neuen, sobald es welche gibt!
                    </div>
                  )}
                </>
              )}
              
              {/* Action buttons */}
              {(processState.stage === 'accepted' || 
                (processState.stage === 'declined' && processState.replacementAssignments.length === 0) ||
                (processState.stage === 'partially_accepted' && processState.replacementAssignments.length === 0)) && (
                <Button 
                  className="w-full mt-4 bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 text-white"
                  onClick={handleNewAcknowledge}
                >
                  Verstanden
                </Button>
              )}
              
              {(processState.stage === 'declined' || processState.stage === 'partially_accepted') && 
               processState.replacementAssignments.length > 0 && (
                <Button 
                  className="w-full mt-4 bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 text-white"
                  onClick={handleNewSubmitReplacements}
                  disabled={processState.selectedIds.length === 0 || 
                           (processState.rejectedAssignments.length > 0 && 
                            processState.selectedIds.length !== processState.rejectedAssignments.length)}
                >
                  Auswählen
                </Button>
              )}
            </CardContent>
          </Card>
        ) : null}
        
        {false ? ( // Disable old UI completely
          (() => {
            return (
          <Card className="mb-6 border-dashed border-blue-400 dark:border-blue-600 shadow-sm">
            {!isAssignmentCollapsed ? (
            <>
              <CardHeader>
                <CardTitle className="text-gray-600 dark:text-gray-400 text-center">
                  Suche dir <span className="text-gray-600 dark:text-gray-400">deinen</span> <span className="bg-gradient-to-r from-blue-500 to-indigo-600 bg-clip-text text-transparent">nächsten Einsatz</span> <span className="text-gray-600 dark:text-gray-400">selber aus!</span>
                </CardTitle>
                <CardDescription className="text-gray-600 dark:text-gray-400 text-center">Wähle einen verfügbaren Einsatz für die kommenden Tage aus.</CardDescription>
              </CardHeader>
              <CardContent>
                <div 
                  className="space-y-3 max-h-[280px] overflow-y-auto py-3 px-4 [&::-webkit-scrollbar]:hidden"
                  style={{
                    scrollbarWidth: 'none',
                    msOverflowStyle: 'none'
                  }}
                >
                  {assignments.slice(0, 6).map((assignment) => (
                    <div
                      key={assignment.id}
                      className={`p-2.5 border rounded-lg cursor-pointer transition-all relative min-h-[80px]
                                  ${selectedAssignmentIds.includes(assignment.id) 
                                    ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/30 shadow-md scale-105 z-10' 
                                    : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 hover:shadow-sm z-0'}`}
                      onClick={() => handleAssignmentSelect(assignment.id)}
                    >
                      <button 
                        className="absolute top-3 right-3 text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300 opacity-40 hover:opacity-100 transition-opacity"
                        onClick={(e) => handleAssignmentInfoClick(e, assignment)}
                        aria-label="Mehr Details"
                      >
                        <Info className="h-4 w-4" />
                      </button>
                      <div className="flex flex-col">
                        <div className="text-base font-medium text-gray-800 dark:text-gray-200 mb-1">
                          {assignment.date}
                          {assignment.isBuddyTag && (
                            <span className="ml-2 text-xs font-normal text-purple-600 dark:text-purple-400">
                              Buddy mit {assignment.buddyName}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between">
                          <div className="text-sm text-gray-600 dark:text-gray-400">
                            {assignment.location}
                          </div>
                          <div className="relative inline-flex">
                            <div className="absolute inset-0 bg-white dark:bg-white opacity-30 rounded-full"></div>
                            <Badge className={`relative text-xs font-medium px-1.5 py-0.5 ${assignment.isBuddyTag ? 'bg-gradient-to-r from-purple-500 to-pink-500' : 'bg-gradient-to-r from-blue-500 to-indigo-600'} text-white border-0 shadow-sm whitespace-nowrap rounded-full text-[10px]`}>
                              <span className="flex items-center">{assignment.time}</span>
                            </Badge>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <Button 
                  className="w-full mt-4 bg-blue-500 hover:bg-blue-600 dark:bg-blue-600 dark:hover:bg-blue-700 text-white"
                  onClick={handleSubmitAssignment}
                  disabled={selectedAssignmentIds.length === 0}
                >
                  <Check className="mr-2 h-4 w-4" /> Auswahl bestätigen
                </Button>
              </CardContent>
            </>
          ) : (
            <>
              <CardHeader className="pb-3">
                <CardTitle className="text-blue-600 dark:text-blue-400 text-center text-lg">
                  <span className="bg-gradient-to-r from-blue-500 to-indigo-600 bg-clip-text text-transparent">Einsatz-Anfragen</span>
                </CardTitle>
                <CardDescription className="text-gray-600 dark:text-gray-400 text-center text-sm">
                  {selectedAssignmentIds.every(id => assignmentStatuses[String(id)] === 'declined') 
                    ? "Leider war jemand schneller als du, suche dir bitte einen Ersatztermin aus."
                    : selectedAssignmentIds.some(id => assignmentStatuses[String(id)] === 'declined')
                    ? `Einige deiner Einsätze wurden abgelehnt. Suche dir bitte ${selectedAssignmentIds.filter(id => assignmentStatuses[String(id)] === 'declined').length} Ersatztermin${selectedAssignmentIds.filter(id => assignmentStatuses[String(id)] === 'declined').length > 1 ? 'e' : ''} aus.`
                    : selectedAssignmentIds.every(id => assignmentStatuses[String(id)] === 'confirmed')
                    ? "Deine Einsätze wurden bestätigt und sind jetzt in deinem Kalender sichtbar. Drücke 'Verstanden' um diese Aufgabe als erledigt zu markieren."
                    : "Du bist in der Warteschlange für diese Termine. Sobald sie vom Nespresso Team bestätigt sind, werden sie in deinem Kalender erscheinen."
                  }
                </CardDescription>
              </CardHeader>
              <CardContent className="pt-0">
                <div className="space-y-3">
                  {selectedAssignmentIds.length > 0 && selectedAssignmentIds.map((assignmentId) => {
                    // Look in both original and replacement assignments
                    let assignment = assignments.find(a => a.id === assignmentId);
                    if (!assignment) {
                      assignment = replacementAssignments.find(a => a.id === assignmentId);
                    }
                    const status = assignmentStatuses[String(assignmentId)] || 'pending';
                    if (!assignment) return null;
                    
                    return (
                      <div key={assignmentId} className="p-2.5 border rounded-lg relative min-h-[80px] border-gray-200 dark:border-gray-700">
                        <div className="flex flex-col">
                          <div className="text-base font-medium text-gray-800 dark:text-gray-200 mb-1">
                              {assignment.date}
                            {assignment.isBuddyTag && (
                              <span className="ml-2 text-xs font-normal text-purple-600 dark:text-purple-400">
                                Buddy mit {assignment.buddyName}
                              </span>
                            )}
                            </div>
                          <div className="flex items-center justify-between">
                            <div className="text-sm text-gray-600 dark:text-gray-400">
                            {assignment.location}
                          </div>
                            <div className="flex items-center space-x-2">
                              <div className="relative inline-flex">
                                <div className="absolute inset-0 bg-white dark:bg-white opacity-30 rounded-full"></div>
                                <Badge className={`relative text-xs font-medium px-1.5 py-0.5 ${assignment.isBuddyTag ? 'bg-gradient-to-r from-purple-500 to-pink-500' : 'bg-gradient-to-r from-blue-500 to-indigo-600'} text-white border-0 shadow-sm whitespace-nowrap rounded-full text-[10px]`}>
                                  <span className="flex items-center">{assignment.time}</span>
                                </Badge>
                        </div>
                          {status === 'pending' && (
                            <Loader2 className="h-4 w-4 text-orange-400 animate-spin" />
                          )}
                          {status === 'confirmed' && (
                            <Check className="h-4 w-4 text-green-500" />
                          )}
                          {status === 'declined' && (
                            <X className="h-4 w-4 text-red-500" />
                          )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
                
                {/* Replacement Assignment Selection - Integrated */}
                {(() => {
                  const hasDeclined = selectedAssignmentIds.some(id => assignmentStatuses[String(id)] === 'declined');
                  return showReplacementAssignments && hasDeclined;
                })() && (
                  <div className="mt-6 pt-6 border-t border-gray-200 dark:border-gray-700">
                    <div className="text-center mb-6">
                      <h3 className="text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2">
                        <span className="bg-gradient-to-r from-blue-500 to-indigo-600 bg-clip-text text-transparent">Ersatztermine auswählen</span>
                      </h3>
                      <p className="text-sm text-gray-600 dark:text-gray-400">
                        Wähle {selectedAssignmentIds.filter(id => assignmentStatuses[String(id)] === 'declined').length} Ersatztermin{selectedAssignmentIds.filter(id => assignmentStatuses[String(id)] === 'declined').length > 1 ? 'e' : ''} aus ({selectedReplacementIds.length}/{selectedAssignmentIds.filter(id => assignmentStatuses[String(id)] === 'declined').length} ausgewählt)
                      </p>
                    </div>
                    
                    <div className="space-y-2">
                      {replacementAssignments.map((assignment) => {
                        const maxReplacements = selectedAssignmentIds.filter(id => assignmentStatuses[String(id)] === 'declined').length;
                        const isSelected = selectedReplacementIds.includes(assignment.id);
                        const isDisabled = !isSelected && selectedReplacementIds.length >= maxReplacements;
                        
                        return (
                        <div
                          key={assignment.id}
                          className={`p-2.5 border rounded-lg transition-all relative min-h-[80px]
                                      ${isSelected 
                                        ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/30 shadow-md scale-[1.02] z-10 cursor-pointer' 
                                        : isDisabled
                                        ? 'border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/30 opacity-50 cursor-not-allowed z-0'
                                        : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 hover:shadow-sm z-0 cursor-pointer'}`}
                          onClick={() => !isDisabled && handleReplacementSelect(assignment.id)}
                        >
                          <button 
                            className="absolute top-3 right-3 text-gray-400 hover:text-gray-600 dark:text-gray-500 dark:hover:text-gray-300 opacity-40 hover:opacity-100 transition-opacity"
                            onClick={(e) => handleAssignmentInfoClick(e, assignment)}
                            aria-label="Mehr Details"
                          >
                            <Info className="h-4 w-4" />
                          </button>
                          <div className="flex flex-col">
                            <div className="text-base font-medium text-gray-800 dark:text-gray-200 mb-1">
                              {assignment.date}
                            </div>
                            <div className="flex items-center justify-between">
                              <div className="text-sm text-gray-600 dark:text-gray-400">
                                {assignment.location}
                              </div>
                              <div className="relative inline-flex">
                                <div className="absolute inset-0 bg-white dark:bg-white opacity-30 rounded-full"></div>
                                <Badge className="relative text-xs font-medium px-1.5 py-0.5 bg-gradient-to-r from-blue-500 to-indigo-600 text-white border-0 shadow-sm whitespace-nowrap rounded-full text-[10px]">
                                  <span className="flex items-center">{assignment.time}</span>
                                </Badge>
                              </div>
                            </div>
                          </div>
                        </div>
                        );
                      })}
                    </div>
                    
                    <Button 
                      className="w-full mt-3 text-white transition-all duration-300 hover:scale-[1.01]"
                      style={{
                        background: 'linear-gradient(135deg, #22C55E, #105F2D)'
                      }}
                      onClick={handleSubmitReplacement}
                      disabled={selectedReplacementIds.length === 0}
                    >
                      <Check className="mr-2 h-3 w-3" /> Auswählen
                    </Button>
                  </div>
                )}
                

                
                {/* Show "Verstanden" button only when all assignments are confirmed */}
                {selectedAssignmentIds.every(id => assignmentStatuses[String(id)] === 'confirmed') && 
                 !showReplacementAssignments && (
                  <Button 
                    className="w-full mt-4 text-white transition-all duration-300 hover:scale-[1.01]"
                    style={{
                      background: 'linear-gradient(135deg, #22C55E, #105F2D)'
                    }}
                    onClick={async () => {
                      // Mark ALL assignments in the process as acknowledged
                      try {
                        // Get all assignment IDs from the process state
                        const allAssignmentIds = [
                          ...processState.waitingAssignments.map(a => a.id),
                          ...processState.acceptedAssignments.map(a => a.id),
                          ...processState.rejectedAssignments.map(a => a.id)
                        ];
                        
                        await Promise.all(
                          allAssignmentIds.map(id => 
                            fetch(`/api/assignments/${id}/invites/acknowledge`, {
                              method: 'POST',
                              credentials: 'include'
                            })
                          )
                        );
                      } catch (error) {
                        console.error('Error acknowledging assignments:', error);
                      }
                      
                      // Clear process in database
                      try {
                        await fetch('/api/assignments/process', {
                          method: 'DELETE',
                          credentials: 'include'
                        });
                      } catch (error) {
                        console.error('Error clearing process:', error);
                      }
                      
                      // Immediately clear critical state to stop all processes
                      setShowAssignmentConfirmation(true);
                      setIsAssignmentCollapsed(false); // This stops the status checking
                      setShowReplacementAssignments(false); // Prevent replacement UI
                      setProcessCompleted(true); // Mark process as complete
                      
                      // After showing confirmation, clear ALL remaining state
                      setTimeout(() => {
                        // Clear ALL assignment-related state
                        setSelectedAssignmentIds([]);
                        setAssignmentStatuses({});
                        setAssignments([]);
                        setHasAvailableAssignments(false);
                        setSelectedReplacementIds([]);
                        setReplacementStatuses({});
                        setReplacementAssignments([]); // Clear replacement data
                        setShowAssignmentConfirmation(false);
                        
                        // Reset process to idle
                        setCurrentProcess({
                          originalIds: [],
                          replacementIds: [],
                          stage: 'idle'
                        });
                        
                        // Reset process completed flag after everything is cleared
                        // This allows new invitations to be loaded
                        setProcessCompleted(false);
                      }, 5000); // Show confirmation for 5 seconds
                    }}
                  >
                    <Check className="mr-2 h-4 w-4" /> Verstanden
                  </Button>
                )}
                

              </CardContent>
            </>
          )}
          </Card>
            );
          })()
        ) : null}



        {/* Health Status Card - Always show this card */}
        <Card className="mb-6 border-gray-200 dark:border-gray-700 shadow-md overflow-hidden">
          <div className="flex border-b border-gray-200 dark:border-gray-700">
            <button 
              className={`flex-1 py-2.5 px-4 text-sm font-medium transition-colors relative ${
                activeTab === "krankheit" 
                  ? "text-red-600 dark:text-red-400 bg-gradient-to-t from-rose-50/50 to-transparent dark:from-rose-900/10 dark:to-transparent" 
                  : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800"
              }`}
              onClick={() => setActiveTab("krankheit")}
            >
              <div className="flex items-center justify-center">
                <Thermometer className="h-4 w-4 mr-2 ml-0.5" />
                Krankheit

              </div>
              {activeTab === "krankheit" && (
                <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-gradient-to-r from-red-500 via-red-600 to-rose-600"></div>
              )}
            </button>
            <button 
              className={`flex-1 py-2.5 px-4 text-sm font-medium transition-colors relative ${
                activeTab === "notfall" 
                  ? "text-orange-600 dark:text-orange-400 bg-gradient-to-t from-orange-50/50 to-transparent dark:from-orange-900/10 dark:to-transparent" 
                  : "text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800"
              }`}
              onClick={() => setActiveTab("notfall")}
            >
              <div className="flex items-center justify-center">
                <AlertCircle className="h-4 w-4 mr-2 ml-0.5" />
                Sonderfall
              </div>
              {activeTab === "notfall" && (
                <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-orange-500"></div>
              )}
            </button>
          </div>
          
          <CardContent className={`p-4 ${activeTab === "krankheit" ? "bg-gradient-to-b from-rose-50/60 to-white dark:from-rose-900/10 dark:to-transparent" : "bg-gradient-to-b from-orange-50/60 to-white dark:from-orange-900/10 dark:to-transparent"}`}>
            {activeTab === "krankheit" && (
              <div className="bg-white/80 dark:bg-gray-900/30 rounded-lg p-4 shadow-sm">
                <div className="flex items-center mb-3 justify-center">
                  <Thermometer className="h-5 w-5 text-red-600 mr-2" />
                  <h3 className="text-sm font-medium text-red-600 dark:text-red-400">Krankenstand-Center</h3>
                  </div>
                
                {!(activeSpecialStatus?.is_active && activeSpecialStatus?.status_type === 'krankenstand') && (
                  <div className="bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800 rounded-lg p-3 mb-3">
                    <div className="text-sm text-gray-700 dark:text-gray-300 mb-2 text-center">
                      <p className="mb-2 text-sm whitespace-nowrap">Bei Krankheit ruf bitte diese Nummer an:</p>
                      <div className="text-xs text-gray-600 dark:text-gray-400 space-y-1">
                        <div>Mo-Do 7:30-17:00</div>
                        <div>Fr 7:30-14:00</div>
                        <div>Sa 9:00-12:00</div>
                      </div>
                    </div>
                    <a 
                      href="tel:+43699141630" 
                      className="flex items-center justify-center bg-white dark:bg-gray-800 p-2 rounded-lg border border-rose-100 dark:border-rose-800/50 mb-1.5 hover:bg-rose-50 dark:hover:bg-gray-700 transition-colors"
                    >
                      <span className="font-medium text-base text-red-600 dark:text-red-400">+43 699 141 630</span>
                    </a>
                    <p className="text-xs text-gray-500 dark:text-gray-400 text-center">
                      Nachdem du angerufen hast, drücke den Button, um einen Krankenstand zu beantragen.
                    </p>
                  </div>
                )}
                
                {activeSpecialStatus?.is_active && activeSpecialStatus?.status_type === 'krankenstand' && (
                  <div className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-lg p-3 mb-3">
                    <div className="text-center">
                      <p className="text-lg font-medium text-green-700 dark:text-green-400 mb-1">Aktiver Krankenstand</p>
                      <p className="text-2xl font-bold text-green-600 dark:text-green-300">
                        {(() => {
                          if (!activeSpecialStatus.started_at) return '0';
                          const startDate = new Date(activeSpecialStatus.started_at);
                          const today = new Date();
                          const diffTime = today.getTime() - startDate.getTime();
                          const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24)) + 1;
                          return diffDays;
                        })()} Tag{(() => {
                          if (!activeSpecialStatus.started_at) return 'e';
                          const startDate = new Date(activeSpecialStatus.started_at);
                          const today = new Date();
                          const diffTime = today.getTime() - startDate.getTime();
                          const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24)) + 1;
                          return diffDays === 1 ? '' : 'e';
                        })()}
                      </p>
                    </div>
                  </div>
                )}
                            
                {activeSpecialStatus?.is_active && activeSpecialStatus?.status_type === 'krankenstand' ? (
                  <button 
                    onClick={endActiveSpecialStatus}
                    className="w-full py-2 px-3 bg-gradient-to-r from-red-500 via-red-600 to-rose-600 hover:from-red-600 hover:via-red-700 hover:to-rose-700 text-white font-medium rounded-lg shadow-md transition-all flex items-center justify-center text-sm"
                  >
                    <Thermometer className="h-4 w-4 mr-1.5" />
                    Krankenstand beenden
                  </button>
                ) : !isWaitingForSickConfirmation ? (
        <button 
                    className="w-full py-2 px-3 bg-gradient-to-r from-red-500 via-red-600 to-rose-600 hover:from-red-600 hover:via-red-700 hover:to-rose-700 text-white font-medium rounded-lg shadow-md transition-all flex items-center justify-center text-sm"
                    onClick={() => {
                      setIsWaitingForSickConfirmation(true);
                      createSpecialStatusRequest('krankenstand');
                    }}
        >
                    <Thermometer className="h-4 w-4 mr-1.5" />
                    Krankenstand anfordern
        </button>
                ) : (
                  <div className="space-y-3">
                    <div className="w-full py-2 px-3 bg-gray-100 dark:bg-gray-800 text-red-600 dark:text-red-400 font-medium rounded-lg shadow-md flex items-center justify-center text-sm">
                            <div className="flex items-center">
                        <span>Warten auf Bestätigung</span>
                        <span className="ml-1.5 flex">
                          <span className="animate-bounce mx-0.5 delay-0">.</span>
                          <span className="animate-bounce mx-0.5 delay-100">.</span>
                          <span className="animate-bounce mx-0.5 delay-200">.</span>
                        </span>
                              </div>
                      </div>
                      

                  </div>
                )}
              </div>
            )}
            
            {activeTab === "notfall" && (
              <div className="bg-white/80 dark:bg-gray-900/30 rounded-lg p-4 shadow-sm">
                <div className="flex items-center mb-3 justify-center">
                  <AlertCircle className="h-5 w-5 text-orange-500 mr-2" />
                  <h3 className="text-sm font-medium text-orange-600 dark:text-orange-400">Sonderfall-Center</h3>
                </div>
                
                <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-lg p-3 mb-3">
                  <div className="text-sm text-gray-700 dark:text-gray-300 mb-2 text-center">
                    <p className="mb-2">Im Sonderfall ruf bitte diese Nummer an:</p>
                    <div className="text-xs text-gray-600 dark:text-gray-400 space-y-1">
                      <div>Mo-Do 7:30-17:00</div>
                      <div>Fr 7:30-14:00</div>
                      <div>Sa 9:00-12:00</div>
                    </div>
                  </div>
                  <a 
                    href="tel:+43699141630" 
                    className="flex items-center justify-center bg-white dark:bg-gray-800 p-2 rounded-lg border border-orange-100 dark:border-orange-800/50 mb-1.5 hover:bg-orange-50 dark:hover:bg-gray-700 transition-colors"
                  >
                    <span className="font-medium text-base text-orange-600 dark:text-orange-400">+43 699 141 630</span>
                  </a>
                  <p className="text-xs text-gray-500 dark:text-gray-400 text-center">
                    Nachdem du angerufen hast, drücke den Button, um einen Sonderfall zu beantragen.
                  </p>
                </div>
                
                {activeSpecialStatus?.is_active && activeSpecialStatus?.status_type === 'notfall' ? (
                  <div className="space-y-3">
                    <div className="w-full py-2 px-3 bg-green-100 dark:bg-green-900/30 text-green-600 dark:text-green-400 font-medium rounded-lg shadow-md flex items-center justify-center text-sm">
                      <div className="flex items-center">
                        <div className="relative mr-2">
                          <div className="absolute inset-0 rounded-full bg-green-200 dark:bg-green-700 animate-ping opacity-50"></div>
                          <CheckCircle2 className="h-4 w-4 relative" />
                        </div>
                        <span>Aktiver Sonderfall</span>
                      </div>
                    </div>
                    
                    <button 
                      onClick={endActiveSpecialStatus}
                      className="w-full py-2 px-3 bg-orange-600 hover:bg-orange-700 text-white font-medium rounded-lg shadow-md transition-colors flex items-center justify-center text-sm"
                    >
                      <AlertTriangle className="h-4 w-4 mr-1.5" />
                      Sonderfall beenden
                    </button>
                  </div>
                ) : !isWaitingForEmergencyConfirmation ? (
                  <button 
                    className="w-full py-2 px-3 bg-orange-600 hover:bg-orange-700 text-white font-medium rounded-lg shadow-md transition-colors flex items-center justify-center text-sm"
                    onClick={() => {
                      setIsWaitingForEmergencyConfirmation(true);
                      createSpecialStatusRequest('notfall');
                    }}
                  >
                    <AlertTriangle className="h-4 w-4 mr-1.5" />
                    Sonderfall anfordern
                  </button>
                ) : (
                  <div className="w-full py-2 px-3 bg-gray-100 dark:bg-gray-800 text-orange-600 dark:text-orange-400 font-medium rounded-lg shadow-md flex items-center justify-center text-sm">
                    <div className="flex items-center">
                      <span>Warten auf Bestätigung</span>
                      <span className="ml-1.5 flex">
                        <span className="animate-bounce mx-0.5 delay-0">.</span>
                        <span className="animate-bounce mx-0.5 delay-100">.</span>
                        <span className="animate-bounce mx-0.5 delay-200">.</span>
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Equipment Ordering Card */}
        <div className="mb-6 relative">
        <Card className="border-gray-200 dark:border-gray-700 shadow-md overflow-hidden">
          <CardHeader className="bg-gradient-to-r from-green-500 to-emerald-600 text-white p-4">
            <CardTitle className="text-lg flex items-center">
              <Box className="mr-2 h-5 w-5" />
              Equipment bestellen
            </CardTitle>
            <CardDescription className="text-green-100">
              Bestelle Artikel für deinen nächsten Einsatz
            </CardDescription>
          </CardHeader>
          
          <CardContent className="p-4">
            {equipmentOrderStep === "list" ? (
              <div className="space-y-3 h-64 overflow-y-auto">
                {equipmentItems.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center space-x-3 p-3 bg-gray-50 dark:bg-gray-800/50 rounded-lg border border-gray-100 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800/70 transition-colors cursor-pointer"
                    onClick={() => {
                      setSelectedEquipment(item);
                      setEquipmentOrderStep("confirm");
                    }}
                  >
                    {/* Placeholder image container */}
                    <div className="w-12 h-12 bg-gradient-to-br from-gray-200 to-gray-300 dark:from-gray-700 dark:to-gray-600 rounded-lg flex items-center justify-center flex-shrink-0">
                      <Package className="h-6 w-6 text-gray-500 dark:text-gray-400" />
                    </div>
                    
                    {/* Item details */}
                    <div className="flex-1 min-w-0">
                      <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                        {item.name}
                      </h3>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                        {item.description}
                      </p>
                    </div>
                    
                    {/* Arrow indicator */}
                    <ChevronRight className="h-4 w-4 text-gray-400" />
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-4">
                {/* Selected item display */}
                <div className="flex items-center space-x-3 p-3 bg-green-50 dark:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-700">
                  <div className="w-12 h-12 bg-gradient-to-br from-green-200 to-green-300 dark:from-green-700 dark:to-green-600 rounded-lg flex items-center justify-center flex-shrink-0">
                    <Package className="h-6 w-6 text-green-600 dark:text-green-400" />
                  </div>
                  <div className="flex-1">
                    <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">
                      {selectedEquipment?.name}
                    </h3>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {selectedEquipment?.description}
                    </p>
                  </div>
                </div>
                
                {/* Quantity selector */}
                <div className="space-y-2">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    Anzahl
                  </label>
                  <div className="flex items-center justify-center space-x-6">
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => setEquipmentQuantity(Math.max(1, equipmentQuantity - 1))}
                      disabled={equipmentQuantity <= 1}
                    >
                      <Minus className="h-4 w-4" />
                    </Button>
                    <input
                      type="number"
                      min="1"
                      value={equipmentQuantity}
                      onChange={(e) => setEquipmentQuantity(Math.max(1, parseInt(e.target.value) || 1))}
                      className="text-lg font-medium w-16 text-center bg-transparent border-none outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() => setEquipmentQuantity(equipmentQuantity + 1)}
                    >
                      <Plus className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
                
                {/* Action buttons */}
                <div className="flex space-x-3 pt-2">
                  <Button
                    variant="outline"
                    className="flex-1"
                    onClick={() => {
                      setEquipmentOrderStep("list");
                      setSelectedEquipment(null);
                      setEquipmentQuantity(1);
                    }}
                  >
                    <RotateCcw className="h-4 w-4 mr-2" />
                    Zurück
                  </Button>
                  <Button
                    className="flex-1 bg-green-500 hover:bg-green-600 text-white"
                    onClick={() => {
                      // Handle order submission here
                      // Reset to list view
                      setEquipmentOrderStep("list");
                      setSelectedEquipment(null);
                      setEquipmentQuantity(1);
                    }}
                  >
                    <ShoppingCart className="h-4 w-4 mr-2" />
                    Bestellen
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Dark Overlay with "kommt bald!" */}
        <div className="absolute inset-0 bg-gradient-to-br from-black/40 via-gray-900/50 to-black/40 dark:from-black/50 dark:via-gray-950/60 dark:to-black/50 rounded-lg flex items-center justify-center pointer-events-none z-10 backdrop-blur-[2px]">
          <div className="relative">
            {/* Glow effect behind the box */}
            <div className="absolute inset-0 bg-gradient-to-r from-purple-500/30 to-pink-500/30 blur-xl rounded-lg scale-110"></div>

            {/* Main "kommt bald!" box - clear and sharp, no blur */}
            <div className="relative bg-gradient-to-r from-purple-500 to-pink-500 px-3 py-1.5 rounded-lg shadow-2xl">
              <span className="text-white text-xs font-semibold tracking-wide">kommt bald!</span>
            </div>
          </div>
        </div>
        </div>

        {/* Anstehende Einsätze with Rotating Calendar - REMOVED (belongs only on main dashboard) */}

        {/* Quick Actions - REMOVED (belongs only on main dashboard) */}



      {/* Details Modal */}
      {showDetailsModal && (selectedProposal || selectedAssignment) && (
        <>
          <div 
            className="fixed inset-0 bg-black/30 z-[60] backdrop-blur-sm"
            onClick={() => setShowDetailsModal(false)}
          ></div>
          <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-900 rounded-lg shadow-xl z-[70] p-0 w-96 overflow-hidden">
            {/* Header section */}
            <div className="bg-gradient-to-r from-blue-500 to-indigo-600 p-4 text-white">
              <h3 className="text-lg font-medium flex items-center">
                <Briefcase className="h-5 w-5 mr-2" /> Einsatz Details
              </h3>
              <p className="text-sm text-blue-100 mt-1">
                {selectedProposal ? selectedProposal.date.split(' ')[0] + ' ' + selectedProposal.date.split(' ')[1] : selectedAssignment?.date} 
                <span className="relative inline-flex ml-1">
                <div className="absolute inset-0 bg-white dark:bg-white opacity-15 rounded-full"></div>
                  <span className="relative px-2 py-0.5 rounded-full">
                    {selectedProposal ? selectedProposal.date.split(' ')[2] : selectedAssignment?.time}
                  </span>
                </span>
              </p>
            </div>
            
            {/* Content section */}
            <div className="p-4 space-y-4">
              {/* Market name */}
              <div className="mb-1">
                <h4 className="text-lg font-semibold text-gray-900 dark:text-gray-100">
                  {selectedProposal ? selectedProposal.location : selectedAssignment?.location}
                </h4>
                <p 
                  className="text-sm text-blue-600 dark:text-blue-400 hover:underline cursor-pointer mt-1 flex items-center"
                  onClick={() => handleAddressClick(selectedProposal ? selectedProposal.location : selectedAssignment?.location || '')}
                >
                  <MapPin className="h-4 w-4 mr-1.5 text-blue-500" />
                  {selectedProposal ? selectedProposal.location : selectedAssignment?.location}
                </p>
              </div>
              
              {/* Buddy pill - only show for proposals */}
              {selectedProposal && (
              <div className="flex items-center mt-3">
                <Badge className="text-xs font-medium px-3 py-1.5 bg-gradient-to-r from-purple-500 to-pink-500 text-white border-0 shadow-md whitespace-nowrap rounded-full">
                  <span className="flex items-center">Buddy: Cesira</span>
                </Badge>
              </div>
              )}
            </div>
            
            {/* Footer */}
            <div className="border-t border-gray-200 dark:border-gray-700 p-3">
              <button 
                onClick={() => setShowDetailsModal(false)}
                className="w-full p-2 bg-gray-100 dark:bg-gray-800 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors text-sm font-medium text-gray-700 dark:text-gray-200"
              >
                Schließen
              </button>
            </div>
          </div>
        </>
      )}

      {/* Doctor Note Upload Modal */}
      {showDoctorNoteUpload && (
        <>
          <div 
            className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50" 
            onClick={() => setShowDoctorNoteUpload(false)}
          ></div>
          <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-900 rounded-2xl shadow-2xl z-50 w-[90vw] max-w-md overflow-hidden">
            {/* Header with red gradient */}
            <div className="relative bg-gradient-to-r from-red-500 via-red-600 to-rose-600 text-white p-6">
              <button 
                onClick={() => setShowDoctorNoteUpload(false)}
                className="absolute top-4 right-4 p-1.5 hover:bg-white/20 rounded-lg transition-colors"
              >
                <X className="h-5 w-5" />
              </button>
              
              <div className="text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 bg-white/20 backdrop-blur-sm rounded-full mb-3">
                  <FileText className="h-6 w-6" />
                </div>
                <h2 className="text-xl font-bold mb-1">Krankenbestätigung</h2>
                <p className="text-red-100 text-sm">Füge deine ärztliche Krankenbestätigung hinzu</p>
              </div>
            </div>
            
            {/* Content */}
            <div className="p-6">
              {!doctorNoteUploaded ? (
                <div className="space-y-4">
                  <p className="text-sm text-gray-600 dark:text-gray-400 text-center mb-4">
                    Wähle eine Option, um deine Krankenbestätigung hinzuzufügen:
                  </p>
                  
                  <div className="flex flex-col space-y-3">
              <Button 
                      onClick={() => setDoctorNoteUploaded(true)}
                      className="w-full py-3 bg-gradient-to-r from-red-500 via-red-600 to-rose-600 hover:from-red-600 hover:via-red-700 hover:to-rose-700 text-white font-medium rounded-lg shadow-md transition-all flex items-center justify-center"
                    >
                      <Camera className="h-5 w-5 mr-2" />
                      Mit Kamera aufnehmen
                    </Button>
                    
                    <Button 
                      onClick={() => setDoctorNoteUploaded(true)}
                variant="outline"
                      className="w-full py-3 border-rose-200 dark:border-rose-700 text-red-600 dark:text-red-400 hover:bg-rose-50 dark:hover:bg-rose-900/20 font-medium rounded-lg shadow-md transition-all flex items-center justify-center"
              >
                      <Image className="h-5 w-5 mr-2" />
                      Aus Galerie wählen
              </Button>
                  </div>
                </div>
              ) : (
                <div className="text-center space-y-4">
                  <div className="w-16 h-16 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center mx-auto">
                    <CheckCircle2 className="h-8 w-8 text-green-600 dark:text-green-400" />
                  </div>
                  <div>
                    <h3 className="text-lg font-medium text-gray-900 dark:text-gray-100 mb-1">
                      Erfolgreich hochgeladen
                    </h3>
                    <p className="text-sm text-gray-600 dark:text-gray-400">
                      Deine Krankenbestätigung wurde erfolgreich übermittelt.
                    </p>
                  </div>
              <Button 
                    onClick={() => setShowDoctorNoteUpload(false)}
                    className="w-full py-2 bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg font-medium transition-colors"
                  >
                    Schließen
              </Button>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {locationGate && (
        <>
          <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"></div>
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="location-gate-title"
            className="fixed left-1/2 top-1/2 z-50 w-[90vw] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-gray-900"
          >
            <div className="border-b border-gray-200 p-6 text-center dark:border-gray-700">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 dark:bg-blue-950/50">
                <MapPin className="h-6 w-6 text-blue-600 dark:text-blue-400" />
              </div>
              <h2 id="location-gate-title" className="text-xl font-bold text-gray-900 dark:text-gray-100">
                Standort für den Start prüfen
              </h2>
            </div>
            <div className="space-y-5 p-6">
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/30">
                <p className="text-sm leading-6 text-amber-900 dark:text-amber-100">
                  {locationGate.message}
                </p>
              </div>
              <p className="text-sm text-gray-600 dark:text-gray-400">
                Der Einsatz kann erst gestartet werden, wenn dein aktueller Standort erfolgreich innerhalb von 300 Metern zum Markt geprüft wurde.
              </p>
              <div className="flex gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setLocationGate(null)}
                  className="flex-1"
                >
                  Abbrechen
                </Button>
                <Button
                  type="button"
                  onClick={retryLocationCheck}
                  disabled={isStartingEinsatz}
                  className="flex-1 bg-blue-600 text-white hover:bg-blue-700"
                >
                  {isStartingEinsatz ? (
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <MapPin className="mr-2 h-4 w-4" />
                  )}
                  Erneut prüfen
                </Button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Decline reasons: nothing is sent until every market that was not taken has a reason; "Zurück" returns to the selection */}
      {declineDraft && (() => {
        const missing = missingReasonKeys(declineDraft.groups, declineReasons);
        const done = declineDraft.groups.length - missing.length;
        return (
          <>
            <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[60]" aria-hidden="true"></div>
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="decline-reasons-title"
              className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-900 rounded-2xl shadow-2xl z-[60] w-[90vw] max-w-md max-h-[85vh] flex flex-col overflow-hidden"
            >
              <div className="bg-gradient-to-r from-blue-500 to-indigo-600 text-white p-6 text-center shrink-0">
                <div className="inline-flex items-center justify-center w-12 h-12 bg-white/20 backdrop-blur-sm rounded-full mb-3">
                  <MessageSquare className="h-6 w-6" />
                </div>
                <h2 id="decline-reasons-title" className="text-xl font-bold mb-1">Begründung erforderlich</h2>
                <p className="text-blue-100 text-sm">
                  Bitte schreib für jeden Markt, den du nicht annimmst, warum. Erst dann wird deine Auswahl gesendet.
                </p>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {declineDraft.groups.map((group) => {
                  const fieldId = `decline-reason-${group.key.replace(/[^a-z0-9]+/gi, '-')}`;
                  const isMissing = missing.includes(group.key);
                  const [marketName, ...addressParts] = group.location.split(',');
                  const address = addressParts.join(',').trim();
                  return (
                    <div key={group.key} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                      <label htmlFor={fieldId} className="block">
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-gray-800 dark:text-gray-100">{marketName.trim()}</span>
                          {!isMissing && <Check className="h-4 w-4 shrink-0 text-green-500" aria-label="Begründet" />}
                        </span>
                        {address && (
                          <span className="block text-xs text-gray-500 dark:text-gray-400">{address}</span>
                        )}
                      </label>
                      <div className="mt-2 space-y-1">
                        {group.assignments.map((assignment) => (
                          <div
                            key={assignment.id}
                            className="flex items-center justify-between text-xs text-gray-600 dark:text-gray-300"
                          >
                            <span>{assignment.date}</span>
                            <span className="tabular-nums text-gray-500 dark:text-gray-400">{assignment.time}</span>
                          </div>
                        ))}
                      </div>
                      <Textarea
                        id={fieldId}
                        value={declineReasons[group.key] || ''}
                        onChange={(e) => {
                          const value = e.target.value;
                          setDeclineReasons(prev => ({ ...prev, [group.key]: value }));
                        }}
                        maxLength={DECLINE_REASON_MAX_LENGTH}
                        placeholder="Warum nimmst du diesen Einsatz nicht an?"
                        aria-invalid={isMissing}
                        className="mt-3 w-full min-h-[72px] resize-none text-sm border-gray-200 dark:border-gray-700 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                      />
                    </div>
                  );
                })}
              </div>

              <div className="shrink-0 border-t border-gray-100 dark:border-gray-800 p-4">
                {inviteSubmitError && (
                  <p className="mb-2 text-center text-xs text-red-600 dark:text-red-400">{inviteSubmitError}</p>
                )}
                <p className="mb-3 text-center text-xs text-gray-500 dark:text-gray-400">
                  {done} von {declineDraft.groups.length} {declineDraft.groups.length === 1 ? 'Markt' : 'Märkten'} begründet
                </p>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={handleBackToSelection}
                    disabled={isSubmittingInvites}
                    className="shrink-0 border-gray-200 text-gray-700 dark:border-gray-700 dark:text-gray-200"
                  >
                    <ArrowLeft className="mr-1.5 h-4 w-4" />
                    Zurück
                  </Button>
                  <Button
                    onClick={handleSubmitDeclineReasons}
                    disabled={missing.length > 0 || isSubmittingInvites}
                    className="flex-1 bg-gradient-to-r from-green-500 to-emerald-600 hover:from-green-600 hover:to-emerald-700 text-white disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {isSubmittingInvites ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Absenden'}
                  </Button>
                </div>
              </div>
            </div>
          </>
        );
      })()}

      {/* Early Start Reason Modal */}
      {showEarlyStartModal && (
        <>
          <div 
            className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50" 
            onClick={() => setShowEarlyStartModal(false)}
          ></div>
          <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-900 rounded-2xl shadow-2xl z-50 w-[90vw] max-w-md overflow-hidden">
            {/* Header */}
            <div className="relative bg-gradient-to-r from-blue-500 to-indigo-600 text-white p-6">
                  <button 
                onClick={() => setShowEarlyStartModal(false)}
                className="absolute top-4 right-4 p-1.5 hover:bg-white/20 rounded-lg transition-colors"
              >
                <X className="h-5 w-5" />
                  </button>
              
              <div className="text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 bg-white/20 backdrop-blur-sm rounded-full mb-3">
                  <Clock className="h-6 w-6" />
                </div>
                <h2 className="text-xl font-bold mb-1">Früher Start</h2>
                <p className="text-blue-100 text-sm">Du startest {minutesEarly} Minuten vor der geplanten Zeit</p>
              </div>
            </div>

            {/* Content */}
            <div className="p-6">
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Grund für den frühen Start
                </label>
                <Textarea
                  value={earlyStartReason}
                  onChange={(e) => setEarlyStartReason(e.target.value)}
                  placeholder="Bitte gib einen Grund für den frühen Start an..."
                  className="w-full min-h-[100px] resize-none border-gray-200 dark:border-gray-700 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
                </div>
                
              <div className="flex space-x-3">
                <Button 
                  variant="outline"
                  onClick={() => setShowEarlyStartModal(false)}
                  className="flex-1 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800"
                >
                  Abbrechen
                </Button>
                <Button 
                  onClick={handleEarlyStartSubmit}
                  disabled={!earlyStartReason.trim()}
                  className="flex-1 bg-blue-500 hover:bg-blue-600 text-white disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  Einsatz starten
                </Button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Early End Reason Modal */}
      {showEarlyEndModal && (
        <>
          <div 
            className="fixed inset-0 bg-black/40 backdrop-blur-sm z-50" 
            onClick={cancelCheckout}
          ></div>
          <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-900 rounded-2xl shadow-2xl z-50 w-[90vw] max-w-md overflow-hidden">
            {/* Header with red gradient */}
            <div className="relative bg-gradient-to-r from-red-500 via-red-600 to-rose-600 text-white p-6">
                  <button
                onClick={cancelCheckout}
                className="absolute top-4 right-4 p-1.5 hover:bg-white/20 rounded-lg transition-colors"
              >
                <X className="h-5 w-5" />
                  </button>
              
              <div className="text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 bg-white/20 backdrop-blur-sm rounded-full mb-3">
                  <StopCircle className="h-6 w-6" />
                </div>
                <h2 className="text-xl font-bold mb-1">Früher Abschluss</h2>
                <p className="text-red-100 text-sm">
                  Du beendest {minutesEarlyEnd >= 60 
                    ? `${Math.floor(minutesEarlyEnd / 60)} ${Math.floor(minutesEarlyEnd / 60) === 1 ? 'Stunde' : 'Stunden'}${minutesEarlyEnd % 60 > 0 ? ` und ${minutesEarlyEnd % 60} ${minutesEarlyEnd % 60 === 1 ? 'Minute' : 'Minuten'}` : ''}`
                    : `${minutesEarlyEnd} ${minutesEarlyEnd === 1 ? 'Minute' : 'Minuten'}`
                  } vor der geplanten Zeit
                </p>
              </div>
            </div>
            
            {/* Content */}
            <div className="p-6">
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                  Grund für das frühe Ende
                </label>
                <Textarea
                  value={earlyEndReason}
                  onChange={(e) => setEarlyEndReason(e.target.value)}
                  placeholder="Bitte gib einen Grund für das frühe Ende an..."
                  className="w-full min-h-[100px] resize-none border-gray-200 dark:border-gray-700 rounded-lg focus:ring-2 focus:ring-red-500 focus:border-transparent"
                />
              </div>
              
              <div className="flex space-x-3">
                <Button 
                  variant="outline"
                  onClick={cancelCheckout}
                  className="flex-1 border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-800"
                >
                  Abbrechen
                </Button>
                <Button 
                  onClick={handleEarlyEndSubmit}
                  disabled={!earlyEndReason.trim()}
                  className="flex-1 bg-gradient-to-r from-red-500 to-red-600 hover:from-red-600 hover:to-red-700 text-white disabled:opacity-50 disabled:cursor-not-allowed shadow-lg"
            >
                  Einsatz beenden
                </Button>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Maps Modal (copied from dashboard) */}
      {showMapsModal && (
        <>
          <div 
            className="fixed inset-0 bg-black/30 z-[60] backdrop-blur-sm" // Ensure modal overlay is above footer but below modal content
            onClick={() => setShowMapsModal(false)}
          ></div>
          <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white dark:bg-gray-900 rounded-lg shadow-xl z-[70] p-4 w-72">
            <h3 className="text-lg font-medium mb-3 text-gray-900 dark:text-gray-100">Wegbeschreibung zu</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">{selectedAddress}</p>
            <div className="grid grid-cols-2 gap-3">
              <button 
                onClick={openInGoogleMaps}
                className="flex items-center justify-center py-2.5 px-3 bg-white border border-gray-200 dark:border-gray-700 dark:bg-gray-800 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors shadow-sm"
              >
                <img src="/icons/google-maps-icon.svg" alt="Google Maps" width={20} height={20} className="mr-2"/>
                <span className="font-medium text-sm text-gray-800 dark:text-gray-200">Google Maps</span>
              </button>
              <button 
                onClick={openInAppleMaps}
                className="flex items-center justify-center py-2.5 px-3 bg-white border border-gray-200 dark:border-gray-700 dark:bg-gray-800 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors shadow-sm"
              >
                 <img src="/icons/apple-maps-icon.svg" alt="Apple Maps" width={20} height={20} className="mr-2"/>
                <span className="font-medium text-sm text-gray-800 dark:text-gray-200">Apple Maps</span>
              </button>
            </div>
            <button 
              onClick={() => setShowMapsModal(false)}
              className="w-full mt-3 p-2 bg-gray-100 dark:bg-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors text-sm text-gray-700 dark:text-gray-200"
            >
              Abbrechen
            </button>
          </div>
        </>
      )}

      <HistoricalCheckoutDialog open={showHistoricalCheckout} assignment={checkoutTargetRef.current?.assignment}
        startedAt={trackingData?.actual_start_time} onCancel={cancelCheckout}
        onConfirm={end => { const target = checkoutTargetRef.current; if (!target) return; target.endTime = end; target.historical = true; setShowHistoricalCheckout(false); void handleCompleteEinsatz(); }} />
      {/* Photo Upload Modal */}
      {showPhotoUploadModal && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl w-[90vw] max-w-md overflow-hidden">
            {/* Header */}
            <div className="relative bg-gradient-to-r from-blue-500 via-blue-600 to-indigo-600 text-white p-6">
              <button type="button" aria-label="Fotoabschluss abbrechen" onClick={cancelCheckout} disabled={isUploadingPhoto || isCompletingEinsatz} className="absolute right-4 top-4 rounded-lg p-1 disabled:opacity-50"><X className="h-5 w-5" /></button>
              <div className="text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 bg-white/20 backdrop-blur-sm rounded-full mb-3">
                  <Camera className="h-6 w-6" />
                </div>
                <h2 className="text-xl font-bold mb-1">{getPhotoTypeTitle(photoUploadStep)}</h2>
                <p className="text-blue-100 text-sm">Schritt {photoUploadStep}/4</p>
              </div>
            </div>
            
            {/* Content */}
            <div className="p-6">
              <div className="space-y-4">
                <div className="text-center">
                  <p className="text-sm text-gray-600 dark:text-gray-300 mb-4">
                    {photoUploadStep === 4
                      ? 'Optional: Laden Sie ein weiteres Foto hoch (überspringen möglich)'
                      : `Bitte machen Sie ein Foto von ${getPhotoTypeTitle(photoUploadStep).toLowerCase()}`}
                  </p>
                </div>
                
                {/* Photo source selection */}
                <div className="border-2 border-dashed border-gray-300 dark:border-gray-600 rounded-lg p-4">
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handlePhotoInputChange}
                    className="hidden"
                    id="photo-camera-upload"
                    disabled={isUploadingPhoto || isCompletingEinsatz}
                  />
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handlePhotoInputChange}
                    className="hidden"
                    id="photo-gallery-upload"
                    disabled={isUploadingPhoto || isCompletingEinsatz}
                  />

                  {isUploadingPhoto || isCompletingEinsatz ? (
                    <div className="flex min-h-24 flex-col items-center justify-center gap-3 text-center">
                      <Loader2 className="h-8 w-8 animate-spin text-blue-500" />
                      <p className="text-sm text-gray-600 dark:text-gray-300">
                        {isUploadingPhoto ? 'Foto wird hochgeladen...' : 'Einsatz wird abgeschlossen...'}
                      </p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-3">
                      <label
                        htmlFor="photo-camera-upload"
                        className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 py-4 text-sm font-medium text-white transition-colors hover:bg-blue-700"
                      >
                        <Camera className="h-6 w-6" />
                        Kamera
                      </label>
                      <label
                        htmlFor="photo-gallery-upload"
                        className="flex min-h-24 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-4 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-100 dark:hover:bg-gray-700"
                      >
                        <Image className="h-6 w-6" />
                        Galerie
                      </label>
                    </div>
                  )}
                </div>
                
                {/* Progress Indicator */}
                <div className="flex justify-center space-x-2">
                  {[1, 2, 3, 4].map((step) => (
                    <div
                      key={step}
                      className={`w-3 h-3 rounded-full ${
                        step < photoUploadStep 
                          ? 'bg-green-500'  // Completed steps
                          : step === photoUploadStep 
                          ? 'bg-blue-500'   // Current step
                          : 'bg-gray-300'   // Future steps
                      }`}
                    />
                  ))}
                </div>
                
                {photoUploadStep > 1 && (
                  <button
                    onClick={() => setPhotoUploadStep(prev => (prev - 1) as 1 | 2 | 3 | 4)}
                    className="w-full mt-4 p-2 bg-gray-100 dark:bg-gray-700 rounded-lg hover:bg-gray-200 dark:hover:bg-gray-600 transition-colors text-sm text-gray-700 dark:text-gray-200"
                    disabled={isUploadingPhoto || isCompletingEinsatz}
                  >
                    Zurück zum vorherigen Foto
                  </button>
                )}

                {photoUploadStep === 4 && (
                  <button
                    onClick={async () => {
                      await handleCompleteEinsatz(true);
                    }}
                    className="w-full mt-2 p-2 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors text-sm text-gray-700"
                    disabled={isUploadingPhoto || isCompletingEinsatz}
                  >
                    Überspringen und Abschluss
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Notes Popup Modal */}
      {showNotesPopup && (
        <>
          <div 
            className="fixed inset-0 bg-black/30 z-50"
            onClick={handleCloseNotePopup}
          ></div>
          <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white rounded-xl shadow-2xl z-[60] w-[85vw] max-w-[400px] max-h-[500px] overflow-hidden">
            {/* Header */}
            <div className="bg-gradient-to-r from-amber-500 to-orange-600 text-white p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText className="h-5 w-5" />
                  <h3 className="text-lg font-semibold">Wichtige Einsatz Info!</h3>
                </div>
                <button
                  onClick={handleCloseNotePopup}
                  className="p-1 hover:bg-white/20 rounded transition-colors"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            
            {/* Content */}
            <div className="p-4 max-h-[400px] overflow-y-auto [&::-webkit-scrollbar]:hidden" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
              {currentAssignmentNote ? (
                <div className="bg-gray-50 rounded-lg p-4 border border-gray-200">
                  <p className="text-sm text-gray-800 whitespace-pre-wrap leading-relaxed">
                    {currentAssignmentNote}
                  </p>
                </div>
              ) : (
                <div className="text-center py-8">
                  <FileText className="h-12 w-12 text-gray-300 mx-auto mb-3" />
                  <p className="text-gray-500 text-sm">Keine Notiz verfügbar</p>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* Market Popup Modal */}
      {showMarketPopup && (
        <>
          <div 
            className="fixed inset-0 bg-black/30 z-50"
            onClick={() => setShowMarketPopup(false)}
          ></div>
          <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 bg-white rounded-2xl shadow-2xl z-[60] w-[92vw] max-w-[700px] max-h-[75vh] overflow-hidden">
            {/* Header */}
            <div className="bg-gradient-to-r from-purple-500 to-pink-500 text-white p-4">
              <div className="flex items-center justify-between">
                <div className="min-w-0 flex items-center gap-2">
                  <span className="inline-flex items-center justify-center h-8 w-8 rounded-lg bg-white/20">
                    <Store className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-lg font-semibold truncate">{marketData?.name || 'Markt'}</h3>
                    <p className="text-white/90 text-xs truncate">{marketData?.address ? `${marketData.address}${marketData.plz || marketData.city ? ' • ' : ''}${[marketData?.plz, marketData?.city].filter(Boolean).join(' ')}` : '—'}</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {marketData?.cluster && (
                    <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-white/20 border border-white/30">
                      {marketData.cluster === 'wien-noe-bgl' ? 'W/NÖ/BGL' :
                       marketData.cluster === 'steiermark' ? 'ST' :
                       marketData.cluster === 'salzburg' ? 'S' :
                       marketData.cluster === 'oberoesterreich' ? 'OÖ' :
                       marketData.cluster === 'tirol' ? 'T' :
                       marketData.cluster === 'vorarlberg' ? 'V' :
                       marketData.cluster === 'kaernten' ? 'K' : '—'}
                    </span>
                  )}
                  <button
                    onClick={() => setShowMarketPopup(false)}
                    className="p-1 hover:bg-white/20 rounded transition-colors"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
            {/* Content */}
            <div className="p-4 max-h-[60vh] overflow-y-auto [&::-webkit-scrollbar]:hidden" style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}>
              {marketLoading ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    {[0,1,2,3].map(i => (
                      <div key={i} className="h-14 bg-gray-100 rounded-lg animate-skeleton-fade"></div>
                    ))}
                  </div>
                  <div className="h-10 bg-gray-100 rounded-lg animate-skeleton-fade"></div>
                  <div className="grid grid-cols-2 gap-3">
                    {[0,1,2,3].map(i => (
                      <div key={i} className="h-32 bg-gray-100 rounded-lg animate-skeleton-fade"></div>
                    ))}
                  </div>
                </div>
              ) : marketData ? (
                <div className="space-y-6">
                  {/* Basisinformationen */}
                  <section>
                    <h4 className="text-sm font-semibold text-gray-900 mb-2">Basisinformationen</h4>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <div className="rounded-lg border border-gray-200 bg-gray-50 p-2">
                        <div className="text-[11px] text-gray-500">Marktname</div>
                        <div className="text-sm font-medium text-gray-900 truncate">{marketData.name || '—'}</div>
                      </div>
                      <div className="rounded-lg border border-gray-200 bg-gray-50 p-2">
                        <div className="text-[11px] text-gray-500">Adresse</div>
                        <div className="text-sm font-medium text-gray-900 truncate">{marketData.address || '—'}</div>
                      </div>
                      <div className="rounded-lg border border-gray-200 bg-gray-50 p-2">
                        <div className="text-[11px] text-gray-500">PLZ</div>
                        <div className="text-sm font-medium text-gray-900 truncate">{marketData.plz || '—'}</div>
                      </div>
                      <div className="rounded-lg border border-gray-200 bg-gray-50 p-2">
                        <div className="text-[11px] text-gray-500">Ort</div>
                        <div className="text-sm font-medium text-gray-900 truncate">{marketData.city || '—'}</div>
                      </div>
                    </div>
                  </section>
                  {/* Marktleiter */}
                  <section>
                    <h4 className="text-sm font-semibold text-gray-900 mb-2">Marktleiter</h4>
                    <div className="rounded-lg border border-gray-200 bg-gray-50 p-3">
                      <div className="text-sm font-medium text-gray-900">{marketData.marktleiter || '—'}</div>
                      <div className="mt-2 space-y-1 text-sm">
                        <div className="text-gray-700">
                          <span className="text-[11px] text-gray-500 mr-1">Telefon:</span>
                          {marketData.marktleiterPhone ? (
                            <a href={`tel:${marketData.marktleiterPhone}`} className="text-blue-600 hover:underline">{marketData.marktleiterPhone}</a>
                          ) : '—'}
                        </div>
                        <div className="text-gray-700">
                          <span className="text-[11px] text-gray-500 mr-1">E‑Mail:</span>
                          {marketData.marktleiterEmail ? (
                            <a href={`mailto:${marketData.marktleiterEmail}`} className="text-blue-600 hover:underline">{marketData.marktleiterEmail}</a>
                          ) : '—'}
                        </div>
                      </div>
                    </div>
                  </section>
                  {/* Fotos Außenansicht */}
                  <section>
                    <h4 className="text-sm font-semibold text-gray-900 mb-2">Fotos Außenansicht</h4>
                    {Array.isArray(marketData.photosExterior) && marketData.photosExterior.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {marketData.photosExterior.map((p: any, idx: number) => (
                          <figure key={idx} className="rounded-lg border border-gray-200 overflow-hidden bg-white">
                            {p?.url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={p.url} alt="" className="w-full h-40 object-cover" />
                            ) : (
                              <div className="h-40 bg-gray-100"></div>
                            )}
                            {p?.comment && (
                              <figcaption className="text-xs text-gray-600 p-2 border-t border-gray-100">{p.comment}</figcaption>
                            )}
                          </figure>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs text-gray-500">Keine Fotos vorhanden.</div>
                    )}
                  </section>
                  {/* Fotos Innenansicht */}
                  <section>
                    <h4 className="text-sm font-semibold text-gray-900 mb-2">Fotos Innenansicht</h4>
                    {Array.isArray(marketData.photosInterior) && marketData.photosInterior.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {marketData.photosInterior.map((p: any, idx: number) => (
                          <figure key={idx} className="rounded-lg border border-gray-200 overflow-hidden bg-white">
                            {p?.url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={p.url} alt="" className="w-full h-40 object-cover" />
                            ) : (
                              <div className="h-40 bg-gray-100"></div>
                            )}
                            {p?.comment && (
                              <figcaption className="text-xs text-gray-600 p-2 border-t border-gray-100">{p.comment}</figcaption>
                            )}
                          </figure>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs text-gray-500">Keine Fotos vorhanden.</div>
                    )}
                  </section>
                  {/* Fotos Produkte */}
                  <section>
                    <h4 className="text-sm font-semibold text-gray-900 mb-2">Fotos Produkte</h4>
                    {Array.isArray(marketData.photosProducts) && marketData.photosProducts.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {marketData.photosProducts.map((p: any, idx: number) => (
                          <figure key={idx} className="rounded-lg border border-gray-200 overflow-hidden bg-white">
                            {p?.url ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={p.url} alt="" className="w-full h-40 object-cover" />
                            ) : (
                              <div className="h-40 bg-gray-100"></div>
                            )}
                            {p?.comment && (
                              <figcaption className="text-xs text-gray-600 p-2 border-t border-gray-100">{p.comment}</figcaption>
                            )}
                          </figure>
                        ))}
                      </div>
                    ) : (
                      <div className="text-xs text-gray-500">Keine Fotos vorhanden.</div>
                    )}
                  </section>
                </div>
              ) : (
                <div className="text-center py-10 text-sm text-gray-600">Keine Marktdaten verfügbar.</div>
              )}
            </div>
          </div>
        </>
      )}
    </>
  );
}
