import {Fault} from './domain.mjs'

const resources = [
  {
    "category": "Training Materials",
    "title": "Class Materials",
    "format": "Folder",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Class%20Materials"
  },
  {
    "category": "Training Materials",
    "title": "Instructor Guide",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Instructor%20Guide.pdf"
  },
  {
    "category": "Training Materials",
    "title": "Training Plan and Objectives",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Training%20Plan%20and%20Objectives.pdf"
  },
  {
    "category": "Training Documents",
    "title": "Blank Training Log",
    "format": "Excel",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/_layouts/15/Doc.aspx?sourcedoc=%7BC45B7393-DDD6-4D2F-844D-A295ED491D3F%7D&file=BLANK%20Training%20Log.xlsx&action=default&mobileredirect=true"
  },
  {
    "category": "Training Documents",
    "title": "Class Times",
    "format": "PDF",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Instructor%20Documents/Class%20Times.pdf"
  },
  {
    "category": "Training Documents",
    "title": "GRN Class Offering",
    "format": "PDF",
    "fleet": "GRN",
    "url": "https://ertrainers.sharepoint.com/sites/EmergencyResponseTrainersLLC/Shared%20Documents/Instructor%20Documents/Class%20Offering%20GRN.pdf"
  }
]

export function instructorResources(actor,practice) {
  if (actor.role !== 'instructor' || !actor.scopes?.length) {
    throw new Fault(403,'Instructor resource access required')
  }
  const fleets = new Set(actor.scopes.map(scope=>(scope.fleetId ?? '').trim().toUpperCase()))
  if (practice && fleets.has('DEMO-NORTH')) fleets.add('GRN')
  return {sample:practice,resources:resources
    .filter(entry=>!entry.fleet || fleets.has(entry.fleet))
    .map(({category,title,format,url})=>({category,title,format,url:practice ? undefined : url}))}
}
