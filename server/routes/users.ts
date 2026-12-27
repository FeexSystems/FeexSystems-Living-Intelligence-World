import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs/promises';
import { AuthService } from '../lib/services/auth.service';
import { UserService } from '../lib/services/user.service';
import { ActivityLogService } from '../lib/services/activity-log.service';
import { prisma } from '../lib/database';
import { 
  authMiddleware as authenticate,
  rateLimit, 
  rateLimitConfigs, 
  validateRequest 
} from '../lib/middleware/auth.middleware';
import {
  updateUserProfileSchema,
  updateUserEmailSchema,
  UpdateUserProfileInput,
  UpdateUserEmailInput
} from '../lib/validations/user';
import { AuthError } from '../lib/auth';
import { sendOk, sendError } from '../lib/api-response';

const router = Router();
const authService = new AuthService(prisma);
const userService = new UserService(prisma);
const activityLogService = new ActivityLogService(prisma);

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: async (_req, _file, cb) => {
    const uploadDir = path.join(process.cwd(), 'uploads', 'profiles');
    try {
      await fs.mkdir(uploadDir, { recursive: true });
      cb(null, uploadDir);
    } catch (error) {
      cb(error as Error, '');
    }
  },
  filename: (req, file, cb) => {
    const userId = req.user?.id;
    const ext = path.extname(file.originalname);
    const filename = `${userId}-${Date.now()}${ext}`;
    cb(null, filename);
  }
});

const fileFilter = (_req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  // Check file type
  const allowedTypes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  if (allowedTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('Invalid file type. Only JPEG, PNG, and WebP images are allowed.'));
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
    files: 1
  }
});

/**
 * @route GET /api/users/profile
 * @desc Get current user profile with activity summary
 * @access Private
 */
router.get(
  '/profile',
  authenticate,
  async (req: Request, res: Response) => {
    try {
      if (!req.user) {
        return sendError(req, res, 401, {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      }

      // Get user profile
      const user = await authService.getProfile(req.user.id);
      
      // Get user statistics
      const stats = await userService.getUserStats(req.user.id);
      
      // Get recent activity
      const activity = await userService.getUserActivity(req.user.id, 30);

      // Log profile access
      await activityLogService.logActivity({
        userId: req.user.id,
        action: 'PROFILE_VIEWED',
        resource: 'USER_PROFILE',
        resourceId: req.user.id,
        metadata: {
          userAgent: req.headers['user-agent'],
          ip: req.ip
        }
      });

      sendOk(req, res, { user, stats, activity });
    } catch (error) {
      if (error instanceof AuthError) {
        sendError(req, res, error.statusCode, {
          code: error.code,
          message: error.message,
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      } else {
        console.error('Get profile error:', error);
        sendError(req, res, 500, {
          code: 'GET_PROFILE_FAILED',
          message: 'Failed to get user profile',
          details: { type: 'INTERNAL_SERVER_ERROR' },
        });
      }
    }
  }
);

/**
 * @route PUT /api/users/profile
 * @desc Update user profile
 * @access Private
 */
router.put(
  '/profile',
  authenticate,
  rateLimit(rateLimitConfigs.general),
  validateRequest(updateUserProfileSchema),
  async (req: Request, res: Response) => {
    try {
      if (!req.user) {
        return sendError(req, res, 401, {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      }

      const updateData: UpdateUserProfileInput = req.body;
      
      // Get current user data for comparison
      const currentUser = await authService.getProfile(req.user.id);
      
      // Update profile
      const updatedUser = await authService.updateProfile(req.user.id, updateData);

      // Log profile update
      await activityLogService.logActivity({
        userId: req.user.id,
        action: 'PROFILE_UPDATED',
        resource: 'USER_PROFILE',
        resourceId: req.user.id,
        metadata: {
          changes: updateData,
          previousData: {
            firstName: currentUser.firstName,
            lastName: currentUser.lastName,
            email: currentUser.email
          },
          userAgent: req.headers['user-agent'],
          ip: req.ip
        }
      });

      sendOk(req, res, { user: updatedUser });
    } catch (error) {
      if (error instanceof AuthError) {
        sendError(req, res, error.statusCode, {
          code: error.code,
          message: error.message,
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      } else {
        console.error('Update profile error:', error);
        sendError(req, res, 500, {
          code: 'UPDATE_PROFILE_FAILED',
          message: 'Failed to update user profile',
          details: { type: 'INTERNAL_SERVER_ERROR' },
        });
      }
    }
  }
);

/**
 * @route PUT /api/users/profile/email
 * @desc Change the account's email address
 * @access Private
 *
 * Firebase Auth owns identity, so this route applies the change to Firebase
 * first and only then mirrors it onto the local projection. The general
 * profile update route deliberately does not accept an email for this reason.
 */
router.put(
  '/profile/email',
  authenticate,
  rateLimit(rateLimitConfigs.general),
  validateRequest(updateUserEmailSchema),
  async (req: Request, res: Response) => {
    try {
      if (!req.user) {
        return sendError(req, res, 401, {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      }

      const { email } = req.body as UpdateUserEmailInput;
      const updatedUser = await authService.changeEmail(req.user.id, email);

      await activityLogService.logActivity({
        userId: req.user.id,
        action: 'PROFILE_UPDATED',
        resource: 'USER_PROFILE',
        resourceId: req.user.id,
        metadata: {
          changes: { email },
          userAgent: req.headers['user-agent'],
          ip: req.ip,
        },
      });

      sendOk(req, res, { user: updatedUser });
    } catch (error) {
      if (error instanceof AuthError) {
        return sendError(req, res, error.statusCode, {
          code: error.code,
          message: error.message,
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      }
      console.error('Update email error:', error);
      sendError(req, res, 500, {
        code: 'UPDATE_EMAIL_FAILED',
        message: 'Failed to update email address',
        details: { type: 'INTERNAL_SERVER_ERROR' },
      });
    }
  }
);

/**
 * @route POST /api/users/profile/avatar
 * @desc Upload profile avatar image
 * @access Private
 */
router.post(
  '/profile/avatar',
  authenticate,
  rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    maxRequests: 5,
    message: 'Too many avatar upload attempts, please try again later',
  }),
  (req: Request, res: Response, next: NextFunction) => {
    upload.single('avatar')(req, res, (err: any) => {
      if (err) {
        return sendError(req, res, 400, {
          code: 'INVALID_FILE',
          message: err.message || 'Invalid file',
          details: { type: 'VALIDATION_ERROR' },
        });
      }
      next();
    });
  },
  async (req: Request, res: Response) => {
    try {
      if (!req.user) {
        return sendError(req, res, 401, {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      }

      if (!req.file) {
        return sendError(req, res, 400, {
          code: 'NO_FILE_UPLOADED',
          message: 'No file uploaded',
          details: { type: 'VALIDATION_ERROR' },
        });
      }

      // Get current user to check for existing avatar
      const currentUser = await authService.getProfile(req.user.id);
      
      // Delete old avatar if exists
      if (currentUser.profileImageUrl) {
        try {
          const oldImagePath = path.join(process.cwd(), 'uploads', 'profiles', path.basename(currentUser.profileImageUrl));
          await fs.unlink(oldImagePath);
        } catch (error) {
          // Don't fail if old image deletion fails
          console.warn('Failed to delete old avatar:', error);
        }
      }

      // Update user with new avatar URL
      const avatarUrl = `/uploads/profiles/${req.file.filename}`;
      const updatedUser = await userService.updateUserProfile(req.user.id, {
        profileImageUrl: avatarUrl
      });

      // Log avatar upload
      await activityLogService.logActivity({
        userId: req.user.id,
        action: 'AVATAR_UPLOADED',
        resource: 'USER_PROFILE',
        resourceId: req.user.id,
        metadata: {
          filename: req.file.filename,
          originalname: req.file.originalname,
          fileSize: req.file.size,
          mimeType: req.file.mimetype,
          previousAvatar: currentUser.profileImageUrl,
          userAgent: req.headers['user-agent'],
          ip: req.ip
        }
      });

      sendOk(req, res, { user: updatedUser, avatarUrl });
    } catch (error) {
      // Clean up uploaded file if there was an error
      if (req.file) {
        try {
          await fs.unlink(req.file.path);
        } catch (cleanupError) {
          console.warn('Failed to cleanup uploaded file:', cleanupError);
        }
      }

      if (error instanceof AuthError) {
        sendError(req, res, error.statusCode, {
          code: error.code,
          message: error.message,
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      } else {
        console.error('Avatar upload error:', error);
        sendError(req, res, 500, {
          code: 'AVATAR_UPLOAD_FAILED',
          message: 'Failed to upload avatar',
          details: { type: 'INTERNAL_SERVER_ERROR' },
        });
      }
    }
  }
);

/**
 * @route DELETE /api/users/profile/avatar
 * @desc Delete profile avatar image
 * @access Private
 */
router.delete(
  '/profile/avatar',
  authenticate,
  async (req: Request, res: Response) => {
    try {
      if (!req.user) {
        return sendError(req, res, 401, {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      }

      // Get current user to check for existing avatar
      const currentUser = await authService.getProfile(req.user.id);
      
      if (!currentUser.profileImageUrl) {
        return sendError(req, res, 400, {
          code: 'NO_AVATAR_EXISTS',
          message: 'No avatar to delete',
          details: { type: 'VALIDATION_ERROR' },
        });
      }

      // Delete avatar file
      try {
        const imagePath = path.join(process.cwd(), 'uploads', 'profiles', path.basename(currentUser.profileImageUrl));
        await fs.unlink(imagePath);
      } catch (error) {
        console.warn('Failed to delete avatar file:', error);
      }

      // Update user to remove avatar URL
      const updatedUser = await userService.updateUserProfile(req.user.id, {
        profileImageUrl: null
      });

      // Log avatar deletion
      await activityLogService.logActivity({
        userId: req.user.id,
        action: 'AVATAR_DELETED',
        resource: 'USER_PROFILE',
        resourceId: req.user.id,
        metadata: {
          deletedAvatar: currentUser.profileImageUrl,
          userAgent: req.headers['user-agent'],
          ip: req.ip
        }
      });

      sendOk(req, res, { user: updatedUser });
    } catch (error) {
      if (error instanceof AuthError) {
        sendError(req, res, error.statusCode, {
          code: error.code,
          message: error.message,
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      } else {
        console.error('Avatar delete error:', error);
        sendError(req, res, 500, {
          code: 'AVATAR_DELETE_FAILED',
          message: 'Failed to delete avatar',
          details: { type: 'INTERNAL_SERVER_ERROR' },
        });
      }
    }
  }
);

/**
 * @route GET /api/users/profile/activity
 * @desc Get user activity logs
 * @access Private
 */
router.get(
  '/profile/activity',
  authenticate,
  async (req: Request, res: Response) => {
    try {
      if (!req.user) {
        return sendError(req, res, 401, {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication required',
          details: { type: 'AUTHENTICATION_ERROR' },
        });
      }

      const page = parseInt(req.query.page as string) || 1;
      const limit = parseInt(req.query.limit as string) || 20;
      const action = req.query.action as string;
      const resource = req.query.resource as string;

      const activities = await activityLogService.getUserActivities(
        req.user.id,
        page,
        limit,
        { action, resource }
      );

      sendOk(req, res, activities);
    } catch (error) {
      console.error('Get activity logs error:', error);
      sendError(req, res, 500, {
        code: 'GET_ACTIVITY_LOGS_FAILED',
        message: 'Failed to get activity logs',
        details: { type: 'INTERNAL_SERVER_ERROR' },
      });
    }
  }
);

export default router;