import mongoose from 'mongoose';
import Event from '../models/Event.js';
import Delivery from '../models/Delivery.js';
import Source from '../models/Source.js';
import Destination from '../models/Destination.js';

export const getDashboardStats = async (req, res, next) => {
  try {
    const userObjectId = new mongoose.Types.ObjectId(req.userId);

    const [eventAgg, deliveryAgg, sourcesCount, destinationsCount, recentEventsRaw] =
      await Promise.all([
        Event.aggregate([
          { $match: { userId: userObjectId } },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ]),
        Delivery.aggregate([
          { $match: { userId: userObjectId } },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ]),
        Source.countDocuments({ userId: userObjectId }),
        Destination.countDocuments({ userId: userObjectId }),
        Event.find({ userId: userObjectId })
          .sort({ receivedAt: -1, createdAt: -1 })
          .limit(5)
          .select('sourceId eventType status destinationCount receivedAt createdAt')
          .populate('sourceId', 'name slug isActive'),
      ]);

    const eventCounts = {
      received: 0,
      no_destinations: 0,
      processing: 0,
      delivered: 0,
      partial_failure: 0,
      failed: 0,
    };
    let totalEvents = 0;
    for (const row of eventAgg) {
      if (Object.prototype.hasOwnProperty.call(eventCounts, row._id)) {
        eventCounts[row._id] = row.count;
      }
      totalEvents += row.count;
    }

    const deliveryCounts = {
      pending: 0,
      processing: 0,
      succeeded: 0,
      failed: 0,
    };
    let totalDeliveries = 0;
    for (const row of deliveryAgg) {
      if (Object.prototype.hasOwnProperty.call(deliveryCounts, row._id)) {
        deliveryCounts[row._id] = row.count;
      }
      totalDeliveries += row.count;
    }

    const deliverySuccessRate =
      totalDeliveries > 0
        ? Math.round((deliveryCounts.succeeded / totalDeliveries) * 1000) / 10
        : 0;

    const recentEvents = recentEventsRaw.map((event) => ({
      id: event._id,
      eventType: event.eventType,
      status: event.status,
      destinationCount: event.destinationCount,
      receivedAt: event.receivedAt,
      source: event.sourceId
        ? {
            id: event.sourceId._id,
            name: event.sourceId.name,
            slug: event.sourceId.slug,
            isActive: event.sourceId.isActive,
          }
        : null,
    }));

    return res.json({
      events: {
        total: totalEvents,
        delivered: eventCounts.delivered,
        failed: eventCounts.failed,
        partialFailure: eventCounts.partial_failure,
        processing: eventCounts.processing,
        received: eventCounts.received,
        noDestinations: eventCounts.no_destinations,
      },
      deliveries: {
        total: totalDeliveries,
        succeeded: deliveryCounts.succeeded,
        failed: deliveryCounts.failed,
        pending: deliveryCounts.pending,
        processing: deliveryCounts.processing,
        successRate: deliverySuccessRate,
      },
      resources: {
        sources: sourcesCount,
        destinations: destinationsCount,
      },
      recentEvents,
    });
  } catch (err) {
    return next(err);
  }
};
